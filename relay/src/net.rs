//! Client addresses: who a connection is counted under, and which proxies may say who it is.

use std::net::IpAddr;

/// What one client's connections are counted under, as `relay-room.js`'s `clientKey`: its address,
/// IPv4-mapped IPv6 unmapped, or for IPv6 the /64 it is in. An IPv6 client is usually handed a whole
/// /64 and can take a fresh address from it for every connection.
pub fn client_key(address: &str) -> String {
    let text = address.trim().to_ascii_lowercase();
    if !text.contains(':') {
        return if text.is_empty() {
            "unknown".to_owned()
        } else {
            text
        };
    }
    let unbracketed = text.trim_start_matches('[').trim_end_matches(']');
    let bare = unbracketed.split('%').next().unwrap_or("");
    if let Some(v4) = bare.strip_prefix("::ffff:") {
        if v4.parse::<std::net::Ipv4Addr>().is_ok() {
            return v4.to_owned();
        }
    }
    let halves: Vec<&str> = bare.split("::").collect();
    if halves.len() > 2 {
        return bare.to_owned();
    }
    let split = |half: &str| -> Vec<String> {
        if half.is_empty() {
            Vec::new()
        } else {
            half.split(':').map(str::to_owned).collect()
        }
    };
    let left = split(halves[0]);
    let mut groups = left.clone();
    if halves.len() == 2 {
        let right = split(halves[1]);
        let fill = 8usize.saturating_sub(left.len() + right.len());
        groups.extend(std::iter::repeat_n("0".to_owned(), fill));
        groups.extend(right);
    }
    let prefix: Vec<String> = groups
        .iter()
        .take(4)
        .map(|group| format!("{:x}", u16::from_str_radix(group, 16).unwrap_or(0)))
        .collect();
    format!("{}::/64", prefix.join(":"))
}

pub fn client_key_of(ip: IpAddr) -> String {
    client_key(&ip.to_canonical().to_string())
}

/// An address range from `trusted_proxies`: `10.0.0.0/8`, `fd00::/8`, or one address.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cidr {
    addr: IpAddr,
    prefix: u8,
}

impl Cidr {
    pub fn parse(text: &str) -> Option<Cidr> {
        let (addr, prefix) = match text.split_once('/') {
            Some((addr, prefix)) => (addr.trim(), Some(prefix.trim())),
            None => (text.trim(), None),
        };
        let addr: IpAddr = addr.parse().ok()?;
        let max = if addr.is_ipv4() { 32 } else { 128 };
        let prefix = match prefix {
            Some(p) if !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()) => p.parse().ok()?,
            Some(_) => return None,
            None => max,
        };
        (prefix <= max).then_some(Cidr { addr, prefix })
    }

    pub fn contains(&self, ip: IpAddr) -> bool {
        match (self.addr, ip.to_canonical()) {
            (IpAddr::V4(net), IpAddr::V4(ip)) => {
                let mask = u32::MAX
                    .checked_shl(32 - u32::from(self.prefix))
                    .unwrap_or(0);
                u32::from(net) & mask == u32::from(ip) & mask
            }
            (IpAddr::V6(net), IpAddr::V6(ip)) => {
                let mask = u128::MAX
                    .checked_shl(128 - u32::from(self.prefix))
                    .unwrap_or(0);
                u128::from(net) & mask == u128::from(ip) & mask
            }
            _ => false,
        }
    }
}

impl std::fmt::Display for Cidr {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}/{}", self.addr, self.prefix)
    }
}

/// Hops of `X-Forwarded-For` the relay walks back through, at most: a chain longer than this is
/// read only as far as this from the right.
const MAX_FORWARDED_HOPS: usize = 32;

/// One `X-Forwarded-For` hop: `ip`, `ip:port`, `[v6]` or `[v6]:port`.
pub fn parse_hop(hop: &str) -> Option<IpAddr> {
    let hop = hop.trim();
    if let Ok(ip) = hop.parse::<IpAddr>() {
        return Some(ip.to_canonical());
    }
    if let Some(rest) = hop.strip_prefix('[') {
        let (inner, after) = rest.split_once(']')?;
        let ok = after.is_empty()
            || after
                .strip_prefix(':')
                .is_some_and(|port| port.parse::<u16>().is_ok());
        return if ok {
            inner
                .parse::<std::net::Ipv6Addr>()
                .ok()
                .map(|ip| IpAddr::V6(ip).to_canonical())
        } else {
            None
        };
    }
    let (ip, port) = hop.rsplit_once(':')?;
    port.parse::<u16>().ok()?;
    ip.parse::<std::net::Ipv4Addr>().ok().map(IpAddr::V4)
}

/// Who a connection is from. Only a peer in `trusted` may say whom it forwards for: walking
/// `X-Forwarded-For` from the right, past each trusted proxy, the first untrusted address is the
/// client. A hop that doesn't parse ends the walk at the last trusted proxy before it, never at
/// anything further left, which the client itself could have written.
pub fn client_ip(peer: IpAddr, forwarded: Option<&str>, trusted: &[Cidr]) -> IpAddr {
    let peer = peer.to_canonical();
    let is_trusted = |ip: IpAddr| trusted.iter().any(|cidr| cidr.contains(ip));
    let mut client = peer;
    if !is_trusted(peer) {
        return peer;
    }
    let Some(header) = forwarded else {
        return peer;
    };
    for hop in header.rsplit(',').take(MAX_FORWARDED_HOPS) {
        let Some(ip) = parse_hop(hop) else {
            return client;
        };
        client = ip;
        if !is_trusted(ip) {
            return ip;
        }
    }
    client
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_an_ipv6_client_by_its_64() {
        assert_eq!(client_key("2001:db8:1:2:aaaa::1"), "2001:db8:1:2::/64");
        assert_eq!(
            client_key("2001:DB8:1:2:ffff:ffff:ffff:ffff"),
            "2001:db8:1:2::/64"
        );
        assert_eq!(client_key("2001:db8::1"), "2001:db8:0:0::/64");
        assert_eq!(client_key("[fe80::1%en0]"), "fe80:0:0:0::/64");
        assert_eq!(client_key("::ffff:192.0.2.7"), "192.0.2.7");
        assert_eq!(client_key("192.0.2.7"), "192.0.2.7");
        assert_eq!(client_key(""), "unknown");
        assert_eq!(
            client_key_of("::ffff:192.0.2.7".parse().unwrap()),
            "192.0.2.7"
        );
        assert_eq!(client_key_of("::1".parse().unwrap()), "0:0:0:0::/64");
    }

    #[test]
    fn reads_address_ranges() {
        let net = Cidr::parse("10.0.0.0/8").unwrap();
        assert!(net.contains("10.200.0.1".parse().unwrap()));
        assert!(net.contains("::ffff:10.0.0.1".parse().unwrap()));
        assert!(!net.contains("11.0.0.1".parse().unwrap()));
        assert!(Cidr::parse("0.0.0.0/0")
            .unwrap()
            .contains("8.8.8.8".parse().unwrap()));
        assert!(Cidr::parse("fd00::/8")
            .unwrap()
            .contains("fd12::1".parse().unwrap()));
        assert!(Cidr::parse("192.0.2.1")
            .unwrap()
            .contains("192.0.2.1".parse().unwrap()));
        assert!(!Cidr::parse("192.0.2.1")
            .unwrap()
            .contains("192.0.2.2".parse().unwrap()));
        for bad in [
            "10.0.0.0/33",
            "fd00::/129",
            "nope",
            "10.0.0.0/",
            "10.0.0.0/-1",
            "10.0.0.0/+8",
        ] {
            assert_eq!(Cidr::parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn believes_forwarded_for_only_from_trusted_proxies() {
        let trusted = [Cidr::parse("10.0.0.0/8").unwrap()];
        let proxy: IpAddr = "10.0.0.2".parse().unwrap();
        let outsider: IpAddr = "203.0.113.9".parse().unwrap();
        assert_eq!(client_ip(outsider, Some("1.2.3.4"), &trusted), outsider);
        assert_eq!(client_ip(proxy, None, &trusted), proxy);
        assert_eq!(
            client_ip(proxy, Some("1.2.3.4"), &trusted),
            "1.2.3.4".parse::<IpAddr>().unwrap()
        );
        // A client can write anything on the left; the right-most untrusted address wins.
        assert_eq!(
            client_ip(proxy, Some("6.6.6.6, 1.2.3.4, 10.0.0.7"), &trusted),
            "1.2.3.4".parse::<IpAddr>().unwrap()
        );
        // Garbage to the left of the client's own address doesn't hide the client.
        assert_eq!(
            client_ip(proxy, Some("garbage, 1.2.3.4"), &trusted),
            "1.2.3.4".parse::<IpAddr>().unwrap()
        );
        assert_eq!(client_ip(proxy, Some("1.2.3.4"), &[]), proxy);
    }

    // Was: a client sending `garbage` made the relay fall back to the proxy's address, sharing its
    // budget with everyone behind it; and `ip:port` hops never parsed at all.
    #[test]
    fn reads_ports_and_brackets_and_never_trusts_what_the_client_wrote() {
        let trusted = [Cidr::parse("10.0.0.0/8").unwrap()];
        let proxy: IpAddr = "10.0.0.2".parse().unwrap();
        let ip = |s: &str| s.parse::<IpAddr>().unwrap();
        assert_eq!(
            client_ip(proxy, Some("1.2.3.4:5678"), &trusted),
            ip("1.2.3.4")
        );
        assert_eq!(
            client_ip(proxy, Some("[2001:db8::1]:443"), &trusted),
            ip("2001:db8::1")
        );
        assert_eq!(
            client_ip(proxy, Some("[2001:db8::1]"), &trusted),
            ip("2001:db8::1")
        );
        assert_eq!(
            client_ip(proxy, Some("::ffff:1.2.3.4"), &trusted),
            ip("1.2.3.4")
        );
        assert_eq!(
            client_ip(proxy, Some("1.2.3.4, 10.0.0.9:80"), &trusted),
            ip("1.2.3.4")
        );
        // The hop next to the trusted proxy can't be read: the proxy that sent it is the client.
        assert_eq!(client_ip(proxy, Some("1.2.3.4, garbage"), &trusted), proxy);
        assert_eq!(
            client_ip(proxy, Some("1.2.3.4, garbage, 10.0.0.9"), &trusted),
            ip("10.0.0.9")
        );
        assert_eq!(client_ip(proxy, Some(""), &trusted), proxy);
        // A long header is read only from the right, never given up on.
        let long = format!("{}, 1.2.3.4", vec!["9.9.9.9"; 100].join(", "));
        assert_eq!(client_ip(proxy, Some(&long), &trusted), ip("1.2.3.4"));
        let chain = format!("6.6.6.6, {}", vec!["10.0.0.1"; 40].join(", "));
        assert_eq!(client_ip(proxy, Some(&chain), &trusted), ip("10.0.0.1"));
        for bad in [
            "1.2.3.4:",
            "1.2.3.4:99999",
            "[::1",
            "[::1]x",
            "[1.2.3.4]",
            "::1:80x",
        ] {
            assert_eq!(parse_hop(bad), None, "{bad}");
        }
    }
}
