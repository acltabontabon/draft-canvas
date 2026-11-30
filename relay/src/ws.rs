//! RFC 6455 on the server side, written out so each read is bounded by what the socket may send
//! at that moment: a frame is refused on its header, before a byte of its payload is buffered, and
//! nothing past the current frame is read until the relay asks for it (which is how a carry side
//! that can't keep up stops its sender). No extension is negotiated, so the reserved bits are 0.

use sha1::{Digest, Sha1};
use std::io;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufWriter};
use tokio::sync::{mpsc, watch};
use tokio::time::{timeout_at, Instant};

use crate::encoding::base64_standard;

const OP_CONTINUATION: u8 = 0x0;
const OP_TEXT: u8 = 0x1;
const OP_BINARY: u8 = 0x2;
const OP_CLOSE: u8 = 0x8;
const OP_PING: u8 = 0x9;
const OP_PONG: u8 = 0xa;

/// The handshake's `Sec-WebSocket-Accept` for a client's key.
pub fn accept_key(key: &str) -> String {
    let mut sha = Sha1::new();
    sha.update(key.as_bytes());
    sha.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
    base64_standard(&sha.finalize())
}

/// A client's `Sec-WebSocket-Key`: 16 bytes as base64.
pub fn valid_key(key: &str) -> bool {
    let b = key.as_bytes();
    b.len() == 24
        && b.ends_with(b"==")
        && b[..22]
            .iter()
            .all(|c| c.is_ascii_alphanumeric() || *c == b'+' || *c == b'/')
}

/// What a socket may send now: the largest text and binary message, or `None` to refuse that kind
/// on its header.
#[derive(Clone, Copy, Debug)]
pub struct Accept {
    pub text: Option<usize>,
    pub binary: Option<usize>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Msg {
    Text(String),
    Binary(Vec<u8>),
    Ping(Vec<u8>),
    Pong,
    /// The client's close, with its code if it gave one.
    Close(Option<u16>),
}

#[derive(Debug, PartialEq, Eq)]
pub enum ReadError {
    /// The connection ended or failed: there is nobody left to send a close to.
    Gone,
    /// A frame RFC 6455 doesn't allow (1002).
    Protocol,
    /// A message past its limit (1009).
    TooLarge,
    /// A message of a kind the socket may not send now (1003).
    Unwanted { binary: bool },
    /// A text message that isn't UTF-8 (1007).
    Utf8,
}

impl ReadError {
    /// The close the relay answers with, if the client can still be told.
    pub fn close(&self) -> Option<(u16, &'static str)> {
        match self {
            ReadError::Gone => None,
            ReadError::Protocol => Some((1002, "protocol")),
            ReadError::TooLarge => Some((1009, "too-large")),
            ReadError::Unwanted { binary: true } => Some((1003, "binary")),
            ReadError::Unwanted { binary: false } => Some((1003, "text")),
            ReadError::Utf8 => Some((1007, "utf-8")),
        }
    }
}

enum Step {
    Need(usize),
    Again,
    Msg(Msg),
}

/// Bytes read from the socket at once, at most (and never past the frame being read).
const READ_CHUNK: usize = 8 * 1024;

/// Reads client frames. Cancel-safe: a `next` dropped mid-frame loses nothing, because bytes move
/// from the socket into `buf` in one step and are parsed out of it in another.
pub struct FrameReader<R> {
    io: R,
    buf: Vec<u8>,
    partial: Option<(bool, Vec<u8>)>,
}

impl<R: AsyncRead + Unpin> FrameReader<R> {
    pub fn new(io: R) -> Self {
        FrameReader {
            io,
            buf: Vec::new(),
            partial: None,
        }
    }

    pub async fn next(&mut self, accept: Accept) -> Result<Msg, ReadError> {
        loop {
            match self.parse(accept)? {
                Step::Msg(msg) => return Ok(msg),
                Step::Again => continue,
                Step::Need(more) => {
                    let mut chunk = [0u8; READ_CHUNK];
                    let want = more.clamp(1, READ_CHUNK);
                    let got = self
                        .io
                        .read(&mut chunk[..want])
                        .await
                        .map_err(|_| ReadError::Gone)?;
                    if got == 0 {
                        return Err(ReadError::Gone);
                    }
                    self.buf.extend_from_slice(&chunk[..got]);
                }
            }
        }
    }

    fn parse(&mut self, accept: Accept) -> Result<Step, ReadError> {
        let b = &self.buf;
        if b.len() < 2 {
            return Ok(Step::Need(2 - b.len()));
        }
        let fin = b[0] & 0x80 != 0;
        let opcode = b[0] & 0x0f;
        if b[0] & 0x70 != 0 || b[1] & 0x80 == 0 {
            return Err(ReadError::Protocol);
        }
        let control = opcode >= 0x8;
        if !matches!(
            opcode,
            OP_CONTINUATION | OP_TEXT | OP_BINARY | OP_CLOSE | OP_PING | OP_PONG
        ) || (control && (!fin || b[1] & 0x7f > 125))
        {
            return Err(ReadError::Protocol);
        }
        let (len, header) = match b[1] & 0x7f {
            126 => {
                if b.len() < 4 {
                    return Ok(Step::Need(4 - b.len()));
                }
                (u64::from(u16::from_be_bytes([b[2], b[3]])), 4)
            }
            127 => {
                if b.len() < 10 {
                    return Ok(Step::Need(10 - b.len()));
                }
                let mut bytes = [0u8; 8];
                bytes.copy_from_slice(&b[2..10]);
                let len = u64::from_be_bytes(bytes);
                if len >> 63 != 0 {
                    return Err(ReadError::Protocol);
                }
                (len, 10)
            }
            short => (u64::from(short), 2),
        };
        if !control {
            let text = match (opcode, &self.partial) {
                (OP_CONTINUATION, Some((text, _))) => *text,
                (OP_CONTINUATION, None) | (OP_TEXT | OP_BINARY, Some(_)) => {
                    return Err(ReadError::Protocol)
                }
                (op, None) => op == OP_TEXT,
                _ => return Err(ReadError::Protocol),
            };
            let limit = if text { accept.text } else { accept.binary };
            let Some(limit) = limit else {
                return Err(ReadError::Unwanted { binary: !text });
            };
            let so_far = self.partial.as_ref().map_or(0, |(_, data)| data.len());
            if len > limit.saturating_sub(so_far) as u64 {
                return Err(ReadError::TooLarge);
            }
        }
        // Within the limit just checked (at most a few hundred KiB) or a control frame's 125.
        let len = usize::try_from(len).map_err(|_| ReadError::TooLarge)?;
        let total = header + 4 + len;
        if b.len() < total {
            return Ok(Step::Need(total - b.len()));
        }
        let mask = [b[header], b[header + 1], b[header + 2], b[header + 3]];
        let mut payload = b[header + 4..total].to_vec();
        for (i, byte) in payload.iter_mut().enumerate() {
            *byte ^= mask[i & 3];
        }
        self.buf.drain(..total);
        match opcode {
            OP_CLOSE => Ok(Step::Msg(Msg::Close(close_code(&payload)?))),
            OP_PING => Ok(Step::Msg(Msg::Ping(payload))),
            OP_PONG => Ok(Step::Msg(Msg::Pong)),
            OP_CONTINUATION => {
                let Some((text, mut data)) = self.partial.take() else {
                    return Err(ReadError::Protocol);
                };
                data.extend_from_slice(&payload);
                if fin {
                    message(text, data).map(Step::Msg)
                } else {
                    self.partial = Some((text, data));
                    Ok(Step::Again)
                }
            }
            op => {
                if fin {
                    message(op == OP_TEXT, payload).map(Step::Msg)
                } else {
                    self.partial = Some((op == OP_TEXT, payload));
                    Ok(Step::Again)
                }
            }
        }
    }
}

fn message(text: bool, data: Vec<u8>) -> Result<Msg, ReadError> {
    if text {
        String::from_utf8(data)
            .map(Msg::Text)
            .map_err(|_| ReadError::Utf8)
    } else {
        Ok(Msg::Binary(data))
    }
}

/// A close code a peer may send (RFC 6455 §7.4).
pub fn sendable(code: u16) -> bool {
    matches!(code, 1000..=1003 | 1007..=1014 | 3000..=4999)
}

fn close_code(payload: &[u8]) -> Result<Option<u16>, ReadError> {
    match payload.len() {
        0 => Ok(None),
        1 => Err(ReadError::Protocol),
        _ => {
            let code = u16::from_be_bytes([payload[0], payload[1]]);
            if !sendable(code) || std::str::from_utf8(&payload[2..]).is_err() {
                return Err(ReadError::Protocol);
            }
            Ok(Some(code))
        }
    }
}

async fn write_frame<W: AsyncWrite + Unpin>(
    w: &mut W,
    opcode: u8,
    payload: &[u8],
) -> io::Result<()> {
    let mut header = [0u8; 10];
    header[0] = 0x80 | opcode;
    let len = payload.len();
    let used = if len < 126 {
        header[1] = len as u8;
        2
    } else if len < 65_536 {
        header[1] = 126;
        header[2..4].copy_from_slice(&(len as u16).to_be_bytes());
        4
    } else {
        header[1] = 127;
        header[2..10].copy_from_slice(&(len as u64).to_be_bytes());
        10
    };
    w.write_all(&header[..used]).await?;
    w.write_all(payload).await
}

// ── The sending side ─────────────────────────────────────────────────────────────────────────────

/// The socket's writer has stopped: it is closing or gone.
#[derive(Debug, PartialEq, Eq)]
pub struct WriterStopped;

#[derive(Debug)]
pub enum Out {
    Text(String),
    Binary(Vec<u8>),
    Pong(Vec<u8>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CloseRequest {
    pub code: u16,
    pub reason: &'static str,
    /// Send what is already queued first (bounded by the close grace).
    pub drain: bool,
    /// Send a close frame at all: not when the connection is already gone.
    pub frame: bool,
}

/// One socket's sending side, shared by whoever may write to it or close it: its own task, its
/// room, its channel partner, and the sweeps. The first close asked for is the one sent.
#[derive(Debug)]
pub struct Link {
    pub id: u64,
    data: mpsc::Sender<Out>,
    control: mpsc::Sender<Out>,
    queued: AtomicUsize,
    queue_bytes: usize,
    request: Mutex<Option<CloseRequest>>,
    closed: watch::Sender<bool>,
}

pub struct Queues {
    data: mpsc::Receiver<Out>,
    control: mpsc::Receiver<Out>,
}

impl Link {
    /// A link whose data queue holds `frames` messages and (for text) `queue_bytes` bytes.
    pub fn new(id: u64, frames: usize, queue_bytes: usize) -> (Arc<Link>, Queues) {
        let (data, data_rx) = mpsc::channel(frames.max(1));
        let (control, control_rx) = mpsc::channel(16);
        let link = Arc::new(Link {
            id,
            data,
            control,
            queued: AtomicUsize::new(0),
            queue_bytes,
            request: Mutex::new(None),
            closed: watch::Sender::new(false),
        });
        (
            link,
            Queues {
                data: data_rx,
                control: control_rx,
            },
        )
    }

    fn request_close(&self, request: CloseRequest) -> bool {
        let Ok(mut current) = self.request.lock() else {
            return false;
        };
        if current.is_some() {
            return false;
        }
        *current = Some(request);
        drop(current);
        self.closed.send_replace(true);
        true
    }

    /// Closes with `code` after what is already queued. Returns whether this was the first close.
    pub fn close(&self, code: u16, reason: &'static str) -> bool {
        self.request_close(CloseRequest {
            code,
            reason,
            drain: true,
            frame: true,
        })
    }

    /// Closes with `code` at once, dropping what is queued: for a client that isn't reading.
    pub fn close_now(&self, code: u16, reason: &'static str) -> bool {
        self.request_close(CloseRequest {
            code,
            reason,
            drain: false,
            frame: true,
        })
    }

    /// The connection is gone: stop without a close frame.
    pub fn gone(&self) -> bool {
        self.request_close(CloseRequest {
            code: 1006,
            reason: "",
            drain: false,
            frame: false,
        })
    }

    pub fn close_request(&self) -> Option<CloseRequest> {
        self.request.lock().ok().and_then(|r| *r)
    }

    pub fn is_closing(&self) -> bool {
        *self.closed.borrow()
    }

    /// Resolves once a close has been asked for.
    pub async fn closed(&self) {
        let mut rx = self.closed.subscribe();
        let _ = rx.wait_for(|closed| *closed).await;
    }

    /// Queues a text frame without waiting. `false` when the client isn't keeping up (or the
    /// socket is closing): the caller decides what that means.
    pub fn send_text(&self, text: String) -> bool {
        if self.is_closing() {
            return false;
        }
        let len = text.len();
        if self.queued.load(Ordering::Relaxed) + len > self.queue_bytes {
            return false;
        }
        self.queued.fetch_add(len, Ordering::Relaxed);
        if self.data.try_send(Out::Text(text)).is_err() {
            self.queued.fetch_sub(len, Ordering::Relaxed);
            return false;
        }
        true
    }

    /// Queues a small frame ahead of the data queue (`waiting`, `paired`, pongs). Dropped if the
    /// control queue is full, which only a client flooding pings can make happen.
    pub fn control(&self, out: Out) -> bool {
        !self.is_closing() && self.control.try_send(out).is_ok()
    }

    pub fn control_text(&self, text: String) -> bool {
        self.control(Out::Text(text))
    }

    /// Queues a carried frame, waiting for room: this wait is the backpressure on the sender.
    pub async fn carry(&self, frame: Vec<u8>) -> Result<(), WriterStopped> {
        self.data
            .send(Out::Binary(frame))
            .await
            .map_err(|_| WriterStopped)
    }
}

/// Writes one socket's frames until a close is asked for, pinging every `ping`. Closing sends what
/// is queued (when asked to), then the close frame, then ends the TCP stream, all within `grace`.
pub async fn write_loop<W: AsyncWrite + Unpin>(
    io: W,
    link: Arc<Link>,
    mut queues: Queues,
    ping: Duration,
    grace: Duration,
    buffer: usize,
) {
    let mut w = BufWriter::with_capacity(buffer, io);
    let mut closed = link.closed.subscribe();
    let mut pings = tokio::time::interval_at(Instant::now() + ping, ping);
    pings.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        let out = tokio::select! {
            biased;
            _ = closed.wait_for(|c| *c) => break,
            Some(out) = queues.control.recv() => Some(out),
            Some(out) = queues.data.recv() => {
                // Only the data queue's text is counted against its byte budget.
                if let Out::Text(text) = &out {
                    link.queued.fetch_sub(text.len(), Ordering::Relaxed);
                }
                Some(out)
            }
            _ = pings.tick() => None,
        };
        let flush = queues.control.is_empty() && queues.data.is_empty();
        let write = write_out(&mut w, out.as_ref(), flush);
        tokio::pin!(write);
        let done = tokio::select! {
            biased;
            result = &mut write => Some(result),
            _ = closed.wait_for(|c| *c) => None,
        };
        match done {
            Some(Ok(())) => {}
            Some(Err(_)) => {
                link.gone();
                return;
            }
            None => {
                // A close arrived mid-frame: finish the frame if this close may wait, else give up
                // on the stream (a half-written frame can't be followed by a close frame).
                let wait = link.close_request().is_some_and(|r| r.drain && r.frame);
                if !wait {
                    return;
                }
                match tokio::time::timeout(grace, &mut write).await {
                    Ok(Ok(())) => break,
                    _ => return,
                }
            }
        }
    }
    let Some(request) = link.close_request() else {
        return;
    };
    if !request.frame {
        return;
    }
    let deadline = Instant::now() + grace;
    let _ = timeout_at(deadline, async {
        if request.drain {
            while let Ok(out) = queues.control.try_recv() {
                write_out(&mut w, Some(&out), false).await?;
            }
            while let Ok(out) = queues.data.try_recv() {
                write_out(&mut w, Some(&out), false).await?;
            }
        }
        let mut payload = Vec::with_capacity(2 + request.reason.len());
        payload.extend_from_slice(&request.code.to_be_bytes());
        let reason = request.reason.as_bytes();
        payload.extend_from_slice(&reason[..reason.len().min(123)]);
        write_frame(&mut w, OP_CLOSE, &payload).await?;
        w.flush().await?;
        w.shutdown().await
    })
    .await;
}

async fn write_out<W: AsyncWrite + Unpin>(
    w: &mut W,
    out: Option<&Out>,
    flush: bool,
) -> io::Result<()> {
    match out {
        Some(Out::Text(text)) => write_frame(w, OP_TEXT, text.as_bytes()).await?,
        Some(Out::Binary(data)) => write_frame(w, OP_BINARY, data).await?,
        Some(Out::Pong(data)) => write_frame(w, OP_PONG, data).await?,
        None => write_frame(w, OP_PING, &[]).await?,
    }
    if flush {
        w.flush().await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn masked(first: u8, payload: &[u8]) -> Vec<u8> {
        let mask = [1u8, 2, 3, 4];
        let mut out = vec![first];
        let len = payload.len();
        if len < 126 {
            out.push(0x80 | len as u8);
        } else if len < 65_536 {
            out.push(0x80 | 126);
            out.extend_from_slice(&(len as u16).to_be_bytes());
        } else {
            out.push(0x80 | 127);
            out.extend_from_slice(&(len as u64).to_be_bytes());
        }
        out.extend_from_slice(&mask);
        out.extend(payload.iter().enumerate().map(|(i, b)| b ^ mask[i & 3]));
        out
    }

    const ANY: Accept = Accept {
        text: Some(100_000),
        binary: Some(100_000),
    };

    async fn read_all(bytes: Vec<u8>, accept: Accept) -> Vec<Result<Msg, ReadError>> {
        let mut reader = FrameReader::new(&bytes[..]);
        let mut out = Vec::new();
        loop {
            let next = reader.next(accept).await;
            let stop = next.is_err();
            out.push(next);
            if stop {
                return out;
            }
        }
    }

    #[test]
    fn computes_the_rfc_accept_key() {
        assert_eq!(
            accept_key("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        );
        assert!(valid_key("dGhlIHNhbXBsZSBub25jZQ=="));
        assert!(!valid_key("short"));
        assert!(!valid_key("dGhlIHNhbXBsZSBub25jZQ=x"));
    }

    #[tokio::test]
    async fn reads_frames_of_every_length_and_kind() {
        let mut bytes = masked(0x81, b"hi");
        bytes.extend(masked(0x82, &vec![7u8; 300]));
        bytes.extend(masked(0x82, &vec![9u8; 70_000]));
        bytes.extend(masked(0x89, b"ping"));
        bytes.extend(masked(0x8a, b""));
        bytes.extend(masked(0x88, &[0x03, 0xe8, b'o', b'k']));
        let got = read_all(bytes, ANY).await;
        assert_eq!(got[0], Ok(Msg::Text("hi".into())));
        assert_eq!(got[1], Ok(Msg::Binary(vec![7u8; 300])));
        assert_eq!(got[2], Ok(Msg::Binary(vec![9u8; 70_000])));
        assert_eq!(got[3], Ok(Msg::Ping(b"ping".to_vec())));
        assert_eq!(got[4], Ok(Msg::Pong));
        assert_eq!(got[5], Ok(Msg::Close(Some(1000))));
        assert_eq!(got[6], Err(ReadError::Gone));
    }

    #[tokio::test]
    async fn reassembles_fragments_with_control_frames_between() {
        let mut bytes = masked(0x01, b"he");
        bytes.extend(masked(0x89, b""));
        bytes.extend(masked(0x80, b"llo"));
        let got = read_all(bytes, ANY).await;
        assert_eq!(got[0], Ok(Msg::Ping(Vec::new())));
        assert_eq!(got[1], Ok(Msg::Text("hello".into())));
        // The limit covers the whole message, not each fragment.
        let mut bytes = masked(0x02, &[0u8; 60]);
        bytes.extend(masked(0x80, &[0u8; 60]));
        let small = Accept {
            text: None,
            binary: Some(100),
        };
        assert_eq!(read_all(bytes, small).await[0], Err(ReadError::TooLarge));
    }

    #[tokio::test]
    async fn refuses_on_the_header_alone() {
        let limited = Accept {
            text: Some(1024),
            binary: None,
        };
        // Only the header is present: refused without waiting for the payload.
        let mut header = vec![0x81, 0x80 | 127];
        header.extend_from_slice(&(1u64 << 40).to_be_bytes());
        assert_eq!(read_all(header, limited).await[0], Err(ReadError::TooLarge));
        assert_eq!(
            read_all(vec![0x82, 0x85], limited).await[0],
            Err(ReadError::Unwanted { binary: true })
        );
        let carry = Accept {
            text: None,
            binary: Some(65_536),
        };
        assert_eq!(
            read_all(vec![0x81, 0x82], carry).await[0],
            Err(ReadError::Unwanted { binary: false })
        );
        assert_eq!(
            read_all(masked(0x82, &vec![0u8; 65_537]), carry).await[0],
            Err(ReadError::TooLarge)
        );
        assert!(
            matches!(read_all(masked(0x82, &vec![0u8; 65_536]), carry).await[0], Ok(Msg::Binary(ref v)) if v.len() == 65_536)
        );
    }

    #[tokio::test]
    async fn refuses_what_rfc_6455_forbids() {
        for bytes in [
            vec![0x81, 0x02, b'h', b'i'],                      // unmasked
            masked(0xc1, b"x"),                                // reserved bit (no extension)
            masked(0x83, b"x"),                                // unknown opcode
            masked(0x09, b"x"),                                // fragmented ping
            masked(0x80, b"x"),          // continuation with nothing to continue
            masked(0x88, &[0x03]),       // one-byte close
            masked(0x88, &[0x03, 0xed]), // 1005 can't be sent
            [masked(0x01, b"a"), masked(0x81, b"b")].concat(), // new message mid-message
        ] {
            let got = read_all(bytes, ANY).await;
            assert_eq!(got.last(), Some(&Err(ReadError::Protocol)), "{got:?}");
        }
        let mut ping = vec![0x89, 0x80 | 126, 0, 200];
        ping.extend_from_slice(&[0; 4]);
        assert_eq!(read_all(ping, ANY).await[0], Err(ReadError::Protocol));
        assert_eq!(
            read_all(masked(0x81, &[0xff, 0xfe]), ANY).await[0],
            Err(ReadError::Utf8)
        );
        assert_eq!(read_all(vec![0x81], ANY).await[0], Err(ReadError::Gone));
    }

    #[tokio::test]
    async fn writes_queued_frames_then_the_close() {
        let (client, server) = tokio::io::duplex(1 << 20);
        let (link, queues) = Link::new(1, 4, 1024);
        let writer = tokio::spawn(write_loop(
            server,
            link.clone(),
            queues,
            Duration::from_secs(60),
            Duration::from_secs(1),
            1024,
        ));
        assert!(link.send_text("one".into()));
        assert!(!link.send_text("x".repeat(2000)), "over the byte budget");
        assert!(link.close(4410, "peer-closed"));
        assert!(!link.close(1000, ""), "the first close wins");
        assert!(!link.send_text("late".into()));
        writer.await.unwrap();
        let mut bytes = Vec::new();
        let mut client = client;
        client.read_to_end(&mut bytes).await.unwrap();
        assert_eq!(&bytes[..5], &[0x81, 3, b'o', b'n', b'e']);
        assert_eq!(&bytes[5..7], &[0x88, 13]);
        assert_eq!(u16::from_be_bytes([bytes[7], bytes[8]]), 4410);
        assert_eq!(&bytes[9..], b"peer-closed");
    }
}
