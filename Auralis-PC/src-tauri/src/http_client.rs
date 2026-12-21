use reqwest::{Client, Proxy, Url};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ProxySource {
    None,
    Env,
    #[cfg_attr(not(windows), allow(dead_code))]
    WindowsRegistry,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct ProxyConfig {
    source: ProxySource,
    http: Option<String>,
    https: Option<String>,
    all: Option<String>,
    no_proxy: String,
}

impl Default for ProxySource {
    fn default() -> Self {
        Self::None
    }
}

pub(crate) fn build_http_client(
    connect_timeout: Duration,
    request_timeout: Duration,
) -> Result<Client, reqwest::Error> {
    Client::builder()
        .no_proxy()
        .proxy(Proxy::custom(resolve_proxy_for_url))
        .connect_timeout(connect_timeout)
        .timeout(request_timeout)
        .redirect(reqwest::redirect::Policy::none())
        .build()
}

fn resolve_proxy_for_url(url: &Url) -> Option<Url> {
    let config = load_active_proxy_config();
    resolve_proxy_with_config(url, &config)
}

fn load_active_proxy_config() -> ProxyConfig {
    let env_config = load_proxy_config_from_env();
    if env_config.source != ProxySource::None {
        return env_config;
    }
    #[cfg(windows)]
    {
        if let Some(win_config) = load_windows_registry_proxy_config() {
            return win_config;
        }
    }
    ProxyConfig::default()
}

fn load_proxy_config_from_env() -> ProxyConfig {
    let is_cgi = std::env::var_os("REQUEST_METHOD").is_some();
    let http = if is_cgi {
        None
    } else {
        first_non_empty_env(&["HTTP_PROXY", "http_proxy"])
    };
    let https = first_non_empty_env(&["HTTPS_PROXY", "https_proxy"]);
    let all = first_non_empty_env(&["ALL_PROXY", "all_proxy"]);
    let no_proxy = first_non_empty_env(&["NO_PROXY", "no_proxy"]).unwrap_or_default();
    let source = if http.is_some() || https.is_some() || all.is_some() {
        ProxySource::Env
    } else {
        ProxySource::None
    };
    ProxyConfig {
        source,
        http,
        https,
        all,
        no_proxy,
    }
}

fn first_non_empty_env(keys: &[&str]) -> Option<String> {
    for key in keys {
        if let Ok(value) = std::env::var(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_owned());
            }
        }
    }
    None
}

#[cfg(windows)]
fn load_windows_registry_proxy_config() -> Option<ProxyConfig> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, REG_DWORD,
        REG_EXPAND_SZ, REG_SZ,
    };

    const MAX_REG_STRING_BYTES: u32 = 64 * 1024;

    struct RegKeyGuard(HKEY);
    impl Drop for RegKeyGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = RegCloseKey(self.0);
            }
        }
    }

    fn wide_null(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn query_dword(key: HKEY, name: &str) -> Option<u32> {
        let name_wide = wide_null(name);
        let mut value_type: u32 = 0;
        let mut data: u32 = 0;
        let mut data_len: u32 = std::mem::size_of::<u32>() as u32;
        let status = unsafe {
            RegQueryValueExW(
                key,
                name_wide.as_ptr(),
                std::ptr::null_mut(),
                &mut value_type,
                (&mut data as *mut u32).cast::<u8>(),
                &mut data_len,
            )
        };
        if status == ERROR_SUCCESS
            && value_type == REG_DWORD
            && data_len == std::mem::size_of::<u32>() as u32
        {
            Some(data)
        } else {
            None
        }
    }

    fn query_string(key: HKEY, name: &str) -> Option<String> {
        let name_wide = wide_null(name);
        let mut value_type: u32 = 0;
        let mut required_bytes: u32 = 0;
        let probe = unsafe {
            RegQueryValueExW(
                key,
                name_wide.as_ptr(),
                std::ptr::null_mut(),
                &mut value_type,
                std::ptr::null_mut(),
                &mut required_bytes,
            )
        };
        if probe != ERROR_SUCCESS
            || !matches!(value_type, REG_SZ | REG_EXPAND_SZ)
            || required_bytes == 0
            || required_bytes > MAX_REG_STRING_BYTES
        {
            return None;
        }
        let unit_len = (required_bytes as usize).div_ceil(2);
        let mut buffer = vec![0u16; unit_len];
        let mut actual_bytes: u32 = (buffer.len() * 2) as u32;
        let status = unsafe {
            RegQueryValueExW(
                key,
                name_wide.as_ptr(),
                std::ptr::null_mut(),
                &mut value_type,
                buffer.as_mut_ptr().cast::<u8>(),
                &mut actual_bytes,
            )
        };
        if status != ERROR_SUCCESS
            || !matches!(value_type, REG_SZ | REG_EXPAND_SZ)
            || (actual_bytes as usize) > buffer.len() * 2
        {
            return None;
        }
        let actual_units = (actual_bytes as usize) / 2;
        let slice = &buffer[..actual_units];
        let end = slice.iter().position(|&unit| unit == 0).unwrap_or(slice.len());
        Some(String::from_utf16_lossy(&slice[..end]))
    }

    let subkey = wide_null("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings");
    let mut handle: HKEY = std::ptr::null_mut();
    let open_status =
        unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut handle) };
    if open_status != ERROR_SUCCESS || handle.is_null() {
        return None;
    }
    let _guard = RegKeyGuard(handle);

    let proxy_enable = query_dword(handle, "ProxyEnable").unwrap_or(0);
    let proxy_server = query_string(handle, "ProxyServer").unwrap_or_default();
    let proxy_override = query_string(handle, "ProxyOverride").unwrap_or_default();
    parse_windows_registry_proxy(proxy_enable, &proxy_server, &proxy_override)
}

fn parse_windows_registry_proxy(
    proxy_enable: u32,
    proxy_server: &str,
    proxy_override: &str,
) -> Option<ProxyConfig> {
    if proxy_enable != 1 {
        return None;
    }
    let server = proxy_server.trim();
    if server.is_empty() {
        return None;
    }
    let (http, https) = parse_wininet_proxy_server(server);
    if http.is_none() && https.is_none() {
        return None;
    }
    Some(ProxyConfig {
        source: ProxySource::WindowsRegistry,
        http,
        https,
        all: None,
        no_proxy: proxy_override.trim().to_owned(),
    })
}

fn parse_wininet_proxy_server(raw: &str) -> (Option<String>, Option<String>) {
    if !raw.contains('=') {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return (None, None);
        }
        return (Some(trimmed.to_owned()), Some(trimmed.to_owned()));
    }
    let mut http = None;
    let mut https = None;
    for entry in raw.split(';') {
        let entry = entry.trim();
        let Some((scheme, value)) = entry.split_once('=') else {
            continue;
        };
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        match scheme.trim().to_ascii_lowercase().as_str() {
            "http" => http = Some(value.to_owned()),
            "https" => https = Some(value.to_owned()),
            _ => {}
        }
    }
    (http, https)
}

fn resolve_proxy_with_config(url: &Url, config: &ProxyConfig) -> Option<Url> {
    if config.source == ProxySource::None {
        return None;
    }
    let scheme = url.scheme();
    if !matches!(scheme, "http" | "https") {
        return None;
    }
    let host = url.host_str()?;
    let port = url.port_or_known_default();
    if should_bypass_proxy(host, port, &config.no_proxy) {
        return None;
    }
    let raw_proxy = match scheme {
        "https" => config.https.as_deref().or(config.all.as_deref()),
        "http" => config.http.as_deref().or(config.all.as_deref()),
        _ => None,
    }?;
    let proxy_url = parse_http_proxy_url(raw_proxy)?;
    // Avoid routing local loopback services (e.g., local MinIO) through a local Windows system proxy.
    if config.source == ProxySource::WindowsRegistry
        && is_loopback_host(host)
        && proxy_url.host_str().is_some_and(is_loopback_host)
    {
        return None;
    }
    Some(proxy_url)
}

fn parse_http_proxy_url(raw: &str) -> Option<Url> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let candidate = if trimmed.contains("://") {
        trimmed.to_owned()
    } else {
        format!("http://{trimmed}")
    };
    let parsed = Url::parse(&candidate).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return None;
    }
    Some(parsed)
}

fn strip_ipv6_brackets(host: &str) -> &str {
    host.strip_prefix('[')
        .and_then(|rest| rest.strip_suffix(']'))
        .unwrap_or(host)
}

fn is_loopback_host(host: &str) -> bool {
    let bare = strip_ipv6_brackets(host).trim();
    if bare.eq_ignore_ascii_case("localhost") {
        return true;
    }
    bare.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

fn should_bypass_proxy(host: &str, port: Option<u16>, no_proxy: &str) -> bool {
    if no_proxy.trim().is_empty() {
        return false;
    }
    let bare_host = strip_ipv6_brackets(host).trim().to_ascii_lowercase();
    let parsed_ip = bare_host.parse::<IpAddr>().ok();
    for raw_rule in no_proxy.split(|ch| ch == ',' || ch == ';') {
        let rule = raw_rule.trim();
        if rule.is_empty() {
            continue;
        }
        if rule == "*" {
            return true;
        }
        if rule.eq_ignore_ascii_case("<local>") {
            if is_loopback_host(&bare_host) || (!bare_host.contains('.') && parsed_ip.is_none()) {
                return true;
            }
            continue;
        }
        if matches_cidr(parsed_ip, rule) {
            return true;
        }
        let (pattern_host, pattern_port) = split_rule_host_port(rule);
        if let Some(required_port) = pattern_port {
            if port != Some(required_port) {
                continue;
            }
        }
        let normalized_pattern = strip_ipv6_brackets(pattern_host).trim().to_ascii_lowercase();
        if normalized_pattern.is_empty() {
            continue;
        }
        if let Some(ip) = parsed_ip {
            if matches_ip_rule(ip, &normalized_pattern) {
                return true;
            }
            continue;
        }
        if matches_domain_rule(&bare_host, &normalized_pattern) {
            return true;
        }
    }
    false
}

fn split_rule_host_port(rule: &str) -> (&str, Option<u16>) {
    if let Some(rest) = rule.strip_prefix('[') {
        if let Some((host, after)) = rest.split_once(']') {
            let port = after.strip_prefix(':').and_then(|p| p.parse::<u16>().ok());
            return (host, port);
        }
        return (rule, None);
    }
    if rule.matches(':').count() == 1 {
        if let Some((host, port_text)) = rule.rsplit_once(':') {
            if let Ok(port) = port_text.parse::<u16>() {
                return (host, Some(port));
            }
        }
    }
    (rule, None)
}

fn matches_cidr(ip: Option<IpAddr>, rule: &str) -> bool {
    let Some(ip) = ip else {
        return false;
    };
    let Some((net_str, prefix_str)) = rule.split_once('/') else {
        return false;
    };
    let Ok(prefix) = prefix_str.trim().parse::<u8>() else {
        return false;
    };
    let Ok(net_ip) = strip_ipv6_brackets(net_str.trim()).parse::<IpAddr>() else {
        return false;
    };
    match (ip, net_ip) {
        (IpAddr::V4(addr), IpAddr::V4(net)) if prefix <= 32 => ipv4_in_cidr(addr, net, prefix),
        (IpAddr::V6(addr), IpAddr::V6(net)) if prefix <= 128 => ipv6_in_cidr(addr, net, prefix),
        _ => false,
    }
}

fn ipv4_in_cidr(addr: Ipv4Addr, net: Ipv4Addr, prefix: u8) -> bool {
    let mask = if prefix == 0 {
        0u32
    } else {
        u32::MAX << (32 - prefix)
    };
    (u32::from(addr) & mask) == (u32::from(net) & mask)
}

fn ipv6_in_cidr(addr: Ipv6Addr, net: Ipv6Addr, prefix: u8) -> bool {
    let mask = if prefix == 0 {
        0u128
    } else {
        u128::MAX << (128 - prefix)
    };
    (u128::from(addr) & mask) == (u128::from(net) & mask)
}

fn matches_ip_rule(ip: IpAddr, pattern: &str) -> bool {
    if let Ok(exact) = pattern.parse::<IpAddr>() {
        return ip == exact;
    }
    // Support Windows WinINet IPv4 prefix wildcards such as "192.168.*", "192.168.*.*", or "10.*.*.*".
    if let IpAddr::V4(addr) = ip {
        let mut prefix = pattern;
        let mut stripped_wildcard = false;
        while let Some(rest) = prefix.strip_suffix(".*") {
            prefix = rest;
            stripped_wildcard = true;
        }
        if stripped_wildcard && !prefix.is_empty() {
            let prefix_parts: Vec<&str> = prefix.split('.').collect();
            let addr_octets = addr.octets();
            if prefix_parts.len() <= 3 {
                return prefix_parts.iter().enumerate().all(|(idx, part)| {
                    part.parse::<u8>().ok() == Some(addr_octets[idx])
                });
            }
        }
    }
    false
}

fn matches_domain_rule(host: &str, pattern: &str) -> bool {
    let suffix = pattern
        .strip_prefix("*.")
        .or_else(|| pattern.strip_prefix('.'))
        .unwrap_or(pattern);
    if suffix.is_empty() {
        return false;
    }
    if host == suffix {
        return true;
    }
    host.strip_suffix(suffix)
        .is_some_and(|prefix| prefix.ends_with('.'))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(raw: &str) -> Url {
        Url::parse(raw).expect("valid test URL")
    }

    #[test]
    fn empty_config_connects_directly() {
        let config = ProxyConfig::default();
        assert_eq!(
            resolve_proxy_with_config(&target("https://example.com/file"), &config),
            None
        );
    }

    #[test]
    fn env_config_applies_scheme_specific_and_all_proxy_rules() {
        let config = ProxyConfig {
            source: ProxySource::Env,
            http: Some("http://127.0.0.1:8081".to_owned()),
            https: Some("http://127.0.0.1:8443".to_owned()),
            all: Some("http://127.0.0.1:8888".to_owned()),
            no_proxy: String::new(),
        };
        assert_eq!(
            resolve_proxy_with_config(&target("http://example.com/a"), &config)
                .as_ref()
                .map(Url::as_str),
            Some("http://127.0.0.1:8081/")
        );
        assert_eq!(
            resolve_proxy_with_config(&target("https://example.com/b"), &config)
                .as_ref()
                .map(Url::as_str),
            Some("http://127.0.0.1:8443/")
        );

        let all_only = ProxyConfig {
            source: ProxySource::Env,
            http: None,
            https: None,
            all: Some("127.0.0.1:8888".to_owned()),
            no_proxy: String::new(),
        };
        assert_eq!(
            resolve_proxy_with_config(&target("https://example.com/c"), &all_only)
                .as_ref()
                .map(Url::as_str),
            Some("http://127.0.0.1:8888/")
        );
    }

    #[test]
    fn no_proxy_handles_domains_wildcards_ports_ips_and_cidr() {
        let config = ProxyConfig {
            source: ProxySource::Env,
            http: Some("http://proxy.example:8080".to_owned()),
            https: Some("http://proxy.example:8080".to_owned()),
            all: None,
            no_proxy: ".corp.local, exact.test:9000, 10.0.0.0/8, 192.168.*, 172.16.*.*, 127.*.*.*, [::1], 2001:db8::/32".to_owned(),
        };
        assert_eq!(
            resolve_proxy_with_config(&target("https://api.corp.local/v1"), &config),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("https://notcorp.local/v1"), &config)
                .as_ref()
                .map(Url::as_str),
            Some("http://proxy.example:8080/")
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://exact.test:9000/obj"), &config),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://exact.test:9001/obj"), &config)
                .as_ref()
                .map(Url::as_str),
            Some("http://proxy.example:8080/")
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://10.20.30.40/x"), &config),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://192.168.12.34:9000/x"), &config),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://172.16.5.9:9000/x"), &config),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://127.0.0.1:9000/x"), &config),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://172.17.5.9:9000/x"), &config)
                .as_ref()
                .map(Url::as_str),
            Some("http://proxy.example:8080/")
        );
        let non_prefix_wildcard = ProxyConfig {
            no_proxy: "192.168.*.1, *.*.*.*".to_owned(),
            ..config.clone()
        };
        assert_eq!(
            resolve_proxy_with_config(&target("http://192.168.12.1:9000/x"), &non_prefix_wildcard)
                .as_ref()
                .map(Url::as_str),
            Some("http://proxy.example:8080/")
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://[::1]:9000/x"), &config),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://[2001:db8::1]/x"), &config),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("https://public.example.org/x"), &config)
                .as_ref()
                .map(Url::as_str),
            Some("http://proxy.example:8080/")
        );

        let wildcard = ProxyConfig {
            no_proxy: "*".to_owned(),
            ..config
        };
        assert_eq!(
            resolve_proxy_with_config(&target("https://public.example.org/x"), &wildcard),
            None
        );
    }

    #[test]
    fn windows_registry_parser_supports_disabled_single_and_multi_protocol() {
        assert_eq!(
            parse_windows_registry_proxy(0, "127.0.0.1:7890", "<local>"),
            None
        );
        let single = parse_windows_registry_proxy(1, "127.0.0.1:7890", "<local>;*.corp.test")
            .expect("single proxy config");
        assert_eq!(single.http.as_deref(), Some("127.0.0.1:7890"));
        assert_eq!(single.https.as_deref(), Some("127.0.0.1:7890"));
        assert_eq!(single.source, ProxySource::WindowsRegistry);

        let multi = parse_windows_registry_proxy(
            1,
            "http=127.0.0.1:7891;https=127.0.0.1:7892;socks=127.0.0.1:7893",
            "<local>",
        )
        .expect("multi-protocol proxy config");
        assert_eq!(multi.http.as_deref(), Some("127.0.0.1:7891"));
        assert_eq!(multi.https.as_deref(), Some("127.0.0.1:7892"));
        assert_eq!(
            resolve_proxy_with_config(&target("http://storage.example/a"), &multi)
                .as_ref()
                .map(Url::as_str),
            Some("http://127.0.0.1:7891/")
        );
        assert_eq!(
            resolve_proxy_with_config(&target("https://storage.example/b"), &multi)
                .as_ref()
                .map(Url::as_str),
            Some("http://127.0.0.1:7892/")
        );
        assert_eq!(
            parse_windows_registry_proxy(1, "socks=127.0.0.1:7893", "<local>"),
            None
        );
    }

    #[test]
    fn windows_local_override_and_loopback_anti_loop_bypass_local_targets() {
        let with_local = parse_windows_registry_proxy(1, "10.0.0.2:8080", "<local>")
            .expect("proxy config");
        assert_eq!(
            resolve_proxy_with_config(&target("http://localhost:9000/bucket"), &with_local),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://127.0.0.1:9000/bucket"), &with_local),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://[::1]:9000/bucket"), &with_local),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("http://minio-intranet:9000/bucket"), &with_local),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("https://storage.example/obj"), &with_local)
                .as_ref()
                .map(Url::as_str),
            Some("http://10.0.0.2:8080/")
        );

        let local_proxy_no_override =
            parse_windows_registry_proxy(1, "127.0.0.1:7890", "").expect("proxy config");
        assert_eq!(
            resolve_proxy_with_config(
                &target("http://127.0.0.1:9000/bucket"),
                &local_proxy_no_override
            ),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(
                &target("http://localhost:9000/bucket"),
                &local_proxy_no_override
            ),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(
                &target("https://storage.example/obj"),
                &local_proxy_no_override
            )
            .as_ref()
            .map(Url::as_str),
            Some("http://127.0.0.1:7890/")
        );
    }

    #[test]
    fn malformed_proxy_url_degrades_to_direct_without_panicking() {
        let config = ProxyConfig {
            source: ProxySource::Env,
            http: Some("socks5://127.0.0.1:1080".to_owned()),
            https: Some("not a valid url :::".to_owned()),
            all: None,
            no_proxy: String::new(),
        };
        assert_eq!(
            resolve_proxy_with_config(&target("http://example.com/a"), &config),
            None
        );
        assert_eq!(
            resolve_proxy_with_config(&target("https://example.com/b"), &config),
            None
        );
    }

    #[test]
    fn build_http_client_succeeds_with_dynamic_proxy_callback() {
        let client = build_http_client(Duration::from_secs(30), Duration::from_secs(300));
        assert!(client.is_ok());
    }
}
