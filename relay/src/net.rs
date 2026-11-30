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

/// Addresses of `X-Forwarded-For` the relay will read: beyond that it is not a proxy chain of ours.
const MAX_FORWARDED_HOPS: usize = 32;

/// Who a connection is from. A peer in `trusted` may say whom it forwards for: walking
/// `X-Forwarded-For` from the right, past every trusted proxy, the first other address wins. A
/// header that doesn't parse is ignored and the peer is taken at its word as the client.
pub fn client_ip(peer: IpAddr, forwarded: Option<&str>, trusted: &[Cidr]) -> IpAddr {
    let peer = peer.to_canonical();
    let is_trusted = |ip: IpAddr| trusted.iter().any(|cidr| cidr.contains(ip));
    if trusted.is_empty() || !is_trusted(peer) {
        return peer;
    }
    let Some(header) = forwarded else {
        return peer;
    };
    let hops: Vec<&str> = header.split(',').map(str::trim).collect();
    if hops.len() > MAX_FORWARDED_HOPS {
        return peer;
    }
    let mut parsed = Vec::with_capacity(hops.len());
    for hop in hops {
        match hop.parse::<IpAddr>() {
            Ok(ip) => parsed.push(ip.to_canonical()),
            Err(_) => return peer,
        }
    }
    let mut client = peer;
    for ip in parsed.into_iter().rev() {
        client = ip;
        if !is_trusted(ip) {
            break;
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
        assert_eq!(client_ip(proxy, Some("garbage, 1.2.3.4"), &trusted), proxy);
        assert_eq!(client_ip(proxy, Some("1.2.3.4"), &[]), proxy);
    }
}
