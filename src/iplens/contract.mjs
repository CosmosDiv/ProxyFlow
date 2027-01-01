// IPLens Multi-Source Provider Contract (19 channels: 15 official APIs + 3 automated Web + 1 manual_only)
// Inherited and refined from IPQuality Next P1/P2/P3 v0.2 & Web4 v06.
export const IPLENS_CONTRACT = Object.freeze({
  "version": "1.0.0-iplens",
  "inheritedFrom": "0.2.0-draft",
  "providers": {
    "maxmind_api": {
      "provider": "maxmind",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "traits",
        "ip_address"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "traits",
            "autonomous_system_number"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "info.asn_org",
          "path": [
            "traits",
            "autonomous_system_organization"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "info.prefix",
          "path": [
            "traits",
            "network"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.country",
          "path": [
            "country",
            "iso_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.registered_country",
          "path": [
            "registered_country",
            "iso_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.continent",
          "path": [
            "continent",
            "code"
          ],
          "type": "continent",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.region",
          "path": [
            "subdivisions",
            "0",
            "names",
            "en"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.city",
          "path": [
            "city",
            "names",
            "en"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.postal",
          "path": [
            "postal",
            "code"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.latitude",
          "path": [
            "location",
            "latitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.longitude",
          "path": [
            "location",
            "longitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.timezone",
          "path": [
            "location",
            "time_zone"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.accuracy_km",
          "path": [
            "location",
            "accuracy_radius"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "maxmind"
        }
      ]
    },
    "ipinfo_api": {
      "provider": "ipinfo",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "info.asn_org",
          "path": [
            "as_name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "info.domain",
          "path": [
            "as_domain"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "geo.country",
          "path": [
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "geo.continent",
          "path": [
            "continent_code"
          ],
          "type": "continent",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        }
      ]
    },
    "scamalytics_api": {
      "provider": "scamalytics",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "scamalytics",
        "ip"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "scores.fraud",
          "path": [
            "scamalytics",
            "scamalytics_score"
          ],
          "type": "percent",
          "access": "observed_unverified",
          "dataset": "scamalytics"
        },
        {
          "field": "scores.fraud_level",
          "path": [
            "scamalytics",
            "scamalytics_risk"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "scamalytics"
        },
        {
          "field": "factor.vpn",
          "path": [
            "scamalytics",
            "scamalytics_proxy",
            "is_vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "scamalytics"
        },
        {
          "field": "factor.hosting",
          "path": [
            "scamalytics",
            "scamalytics_proxy",
            "is_datacenter"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "scamalytics"
        },
        {
          "field": "factor.external_blacklist",
          "path": [
            "scamalytics",
            "is_blacklisted_external"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "scamalytics"
        },
        {
          "field": "factor.public_proxy",
          "path": [
            "external_datasources",
            "firehol",
            "is_proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "firehol"
        },
        {
          "field": "factor.tor",
          "path": [
            "external_datasources",
            "x4bnet",
            "is_tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "x4bnet"
        },
        {
          "field": "factor.spambot",
          "path": [
            "external_datasources",
            "x4bnet",
            "is_blacklisted_spambot"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "x4bnet"
        },
        {
          "field": "factor.operamini_bot",
          "path": [
            "external_datasources",
            "x4bnet",
            "is_bot_operamini"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "x4bnet"
        },
        {
          "field": "factor.semrush_bot",
          "path": [
            "external_datasources",
            "x4bnet",
            "is_bot_semrush"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "x4bnet"
        },
        {
          "field": "geo.country",
          "path": [
            "external_datasources",
            "maxmind_geolite2",
            "ip_country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "info.asn",
          "path": [
            "external_datasources",
            "maxmind_geolite2",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "info.asn_org",
          "path": [
            "external_datasources",
            "maxmind_geolite2",
            "as_name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.city",
          "path": [
            "external_datasources",
            "maxmind_geolite2",
            "ip_city"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "maxmind"
        },
        {
          "field": "geo.country",
          "path": [
            "external_datasources",
            "ipinfo",
            "ip_country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "info.asn",
          "path": [
            "external_datasources",
            "ipinfo",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "info.asn_org",
          "path": [
            "external_datasources",
            "ipinfo",
            "as_name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "factor.blacklist_ipsum",
          "path": [
            "external_datasources",
            "ipsum",
            "ip_blacklisted"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipsum"
        },
        {
          "field": "factor.blacklist_drop",
          "path": [
            "external_datasources",
            "spamhaus_drop",
            "ip_blacklisted"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "spamhaus_drop"
        },
        {
          "field": "factor.google_cloud",
          "path": [
            "external_datasources",
            "google",
            "is_google_cloud"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "google"
        },
        {
          "field": "factor.googlebot",
          "path": [
            "external_datasources",
            "google",
            "is_googlebot"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "google"
        },
        {
          "field": "factor.icloud_relay",
          "path": [
            "scamalytics",
            "scamalytics_proxy",
            "is_apple_icloud_private_relay"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "scamalytics"
        },
        {
          "field": "factor.aws",
          "path": [
            "scamalytics",
            "scamalytics_proxy",
            "is_amazon_aws"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "scamalytics"
        },
        {
          "field": "info.proxy_type",
          "path": [
            "external_datasources",
            "ip2proxy_lite",
            "proxy_type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ip2proxy_lite"
        },
        {
          "field": "info.usage_type",
          "path": [
            "external_datasources",
            "ip2proxy_lite",
            "usage_type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ip2proxy_lite"
        },
        {
          "field": "factor.residential_proxy",
          "path": [
            "scamalytics",
            "scamalytics_proxy",
            "is_resproxy"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "scamalytics"
        },
        {
          "field": "info.isp",
          "path": [
            "scamalytics",
            "scamalytics_isp"
          ],
          "type": "text",
          "access": "conditional",
          "dataset": "scamalytics"
        },
        {
          "field": "info.company",
          "path": [
            "scamalytics",
            "scamalytics_org"
          ],
          "type": "text",
          "access": "conditional",
          "dataset": "scamalytics"
        },
        {
          "field": "scores.isp_fraud",
          "path": [
            "scamalytics",
            "scamalytics_isp_score"
          ],
          "type": "percent",
          "access": "conditional",
          "dataset": "scamalytics"
        },
        {
          "field": "geo.country",
          "path": [
            "external_datasources",
            "dbip",
            "ip_country_code"
          ],
          "type": "country",
          "access": "conditional",
          "dataset": "dbip"
        },
        {
          "field": "info.proxy_type",
          "path": [
            "external_datasources",
            "ip2proxy",
            "proxy_type"
          ],
          "type": "text",
          "access": "conditional",
          "dataset": "ip2proxy"
        }
      ]
    },
    "ipapi_api": {
      "provider": "ipapi.is",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "asn",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "info.asn_org",
          "path": [
            "asn",
            "org"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "info.prefix",
          "path": [
            "asn",
            "route"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "info.company",
          "path": [
            "company",
            "name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "type.asn",
          "path": [
            "asn",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "type.company",
          "path": [
            "company",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "scores.company_abuse",
          "path": [
            "company",
            "abuser_score"
          ],
          "type": "ratio_label",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "scores.asn_abuse",
          "path": [
            "asn",
            "abuser_score"
          ],
          "type": "ratio_label",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "geo.country",
          "path": [
            "location",
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "geo.asn_country",
          "path": [
            "asn",
            "country"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "geo.continent",
          "path": [
            "location",
            "continent"
          ],
          "type": "continent",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "geo.region",
          "path": [
            "location",
            "state"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "geo.city",
          "path": [
            "location",
            "city"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "geo.postal",
          "path": [
            "location",
            "zip"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "geo.latitude",
          "path": [
            "location",
            "latitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "geo.longitude",
          "path": [
            "location",
            "longitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "geo.timezone",
          "path": [
            "location",
            "timezone"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "geo.accuracy",
          "path": [
            "location",
            "accuracy"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "factor.proxy",
          "path": [
            "is_proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "factor.vpn",
          "path": [
            "is_vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "factor.tor",
          "path": [
            "is_tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "factor.hosting",
          "path": [
            "is_datacenter"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "factor.abuse",
          "path": [
            "is_abuser"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "factor.crawler",
          "path": [
            "is_crawler"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "factor.anycast",
          "path": [
            "is_anycast"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "factor.mobile",
          "path": [
            "is_mobile"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "factor.satellite",
          "path": [
            "is_satellite"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        },
        {
          "field": "factor.bogon",
          "path": [
            "is_bogon"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipapi.is"
        }
      ]
    },
    "abuseipdb_api": {
      "provider": "abuseipdb",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "data",
        "ipAddress"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "geo.country",
          "path": [
            "data",
            "countryCode"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "abuseipdb"
        },
        {
          "field": "info.isp",
          "path": [
            "data",
            "isp"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abuseipdb"
        },
        {
          "field": "info.domain",
          "path": [
            "data",
            "domain"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abuseipdb"
        },
        {
          "field": "type.usage",
          "path": [
            "data",
            "usageType"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abuseipdb"
        },
        {
          "field": "scores.abuse_confidence",
          "path": [
            "data",
            "abuseConfidenceScore"
          ],
          "type": "percent",
          "access": "observed_unverified",
          "dataset": "abuseipdb"
        },
        {
          "field": "factor.tor",
          "path": [
            "data",
            "isTor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "abuseipdb"
        },
        {
          "field": "info.whitelisted",
          "path": [
            "data",
            "isWhitelisted"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "abuseipdb"
        },
        {
          "field": "info.report_count",
          "path": [
            "data",
            "totalReports"
          ],
          "type": "count",
          "access": "observed_unverified",
          "dataset": "abuseipdb"
        },
        {
          "field": "info.reporter_count",
          "path": [
            "data",
            "numDistinctUsers"
          ],
          "type": "count",
          "access": "observed_unverified",
          "dataset": "abuseipdb"
        },
        {
          "field": "info.last_reported_at",
          "path": [
            "data",
            "lastReportedAt"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abuseipdb"
        }
      ]
    },
    "ip2location_api": {
      "provider": "ip2location",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "ip2location"
        },
        {
          "field": "info.asn_org",
          "path": [
            "as"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ip2location"
        },
        {
          "field": "geo.country",
          "path": [
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "ip2location"
        },
        {
          "field": "geo.region",
          "path": [
            "region_name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ip2location"
        },
        {
          "field": "geo.city",
          "path": [
            "city_name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ip2location"
        },
        {
          "field": "geo.postal",
          "path": [
            "zip_code"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ip2location"
        },
        {
          "field": "geo.latitude",
          "path": [
            "latitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "ip2location"
        },
        {
          "field": "geo.longitude",
          "path": [
            "longitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "ip2location"
        },
        {
          "field": "geo.utc_offset",
          "path": [
            "time_zone"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ip2location"
        },
        {
          "field": "factor.public_proxy",
          "path": [
            "is_proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ip2location"
        }
      ]
    },
    "proxycheck_api": {
      "provider": "proxycheck",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "{ip}"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "{ip}",
            "network",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "info.asn_org",
          "path": [
            "{ip}",
            "network",
            "provider"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "info.company",
          "path": [
            "{ip}",
            "network",
            "organisation"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "info.prefix",
          "path": [
            "{ip}",
            "network",
            "range"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "type.usage",
          "path": [
            "{ip}",
            "network",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "geo.country",
          "path": [
            "{ip}",
            "location",
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "geo.continent",
          "path": [
            "{ip}",
            "location",
            "continent_code"
          ],
          "type": "continent",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "geo.region",
          "path": [
            "{ip}",
            "location",
            "region_name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "geo.city",
          "path": [
            "{ip}",
            "location",
            "city_name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "geo.postal",
          "path": [
            "{ip}",
            "location",
            "postal_code"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "geo.latitude",
          "path": [
            "{ip}",
            "location",
            "latitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "geo.longitude",
          "path": [
            "{ip}",
            "location",
            "longitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "geo.timezone",
          "path": [
            "{ip}",
            "location",
            "timezone"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "scores.risk",
          "path": [
            "{ip}",
            "detections",
            "risk"
          ],
          "type": "percent",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "scores.detection_confidence",
          "path": [
            "{ip}",
            "detections",
            "confidence"
          ],
          "type": "percent",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "factor.proxy",
          "path": [
            "{ip}",
            "detections",
            "proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "factor.vpn",
          "path": [
            "{ip}",
            "detections",
            "vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "factor.tor",
          "path": [
            "{ip}",
            "detections",
            "tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "factor.hosting",
          "path": [
            "{ip}",
            "detections",
            "hosting"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "factor.anonymous",
          "path": [
            "{ip}",
            "detections",
            "anonymous"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "factor.compromised",
          "path": [
            "{ip}",
            "detections",
            "compromised"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        },
        {
          "field": "factor.scraper",
          "path": [
            "{ip}",
            "detections",
            "scraper"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "proxycheck"
        }
      ]
    },
    "ipqs_api": {
      "provider": "ipqs",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": null,
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "ASN"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "info.isp",
          "path": [
            "ISP"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "info.company",
          "path": [
            "organization"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "geo.country",
          "path": [
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "geo.region",
          "path": [
            "region"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "geo.city",
          "path": [
            "city"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "geo.postal",
          "path": [
            "zip_code"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "geo.latitude",
          "path": [
            "latitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "geo.longitude",
          "path": [
            "longitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "geo.timezone",
          "path": [
            "timezone"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "scores.fraud",
          "path": [
            "fraud_score"
          ],
          "type": "percent",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "factor.proxy",
          "path": [
            "proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "factor.vpn",
          "path": [
            "vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "factor.tor",
          "path": [
            "tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "factor.active_vpn",
          "path": [
            "active_vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "factor.active_tor",
          "path": [
            "active_tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "factor.recent_abuse",
          "path": [
            "recent_abuse"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "factor.bot",
          "path": [
            "bot_status"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "factor.crawler",
          "path": [
            "is_crawler"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipqs"
        },
        {
          "field": "factor.mobile",
          "path": [
            "mobile"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipqs"
        }
      ]
    },
    "ipdata_api": {
      "provider": "ipdata",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "asn",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "ipdata"
        },
        {
          "field": "info.asn_org",
          "path": [
            "asn",
            "name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipdata"
        },
        {
          "field": "type.asn",
          "path": [
            "asn",
            "type"
          ],
          "type": "text",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "geo.country",
          "path": [
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "ipdata"
        },
        {
          "field": "geo.continent",
          "path": [
            "continent_code"
          ],
          "type": "continent",
          "access": "observed_unverified",
          "dataset": "ipdata"
        },
        {
          "field": "geo.region",
          "path": [
            "region"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipdata"
        },
        {
          "field": "geo.city",
          "path": [
            "city"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipdata"
        },
        {
          "field": "geo.postal",
          "path": [
            "postal"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipdata"
        },
        {
          "field": "geo.latitude",
          "path": [
            "latitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "ipdata"
        },
        {
          "field": "geo.longitude",
          "path": [
            "longitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "ipdata"
        },
        {
          "field": "geo.timezone",
          "path": [
            "time_zone",
            "name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipdata"
        },
        {
          "field": "factor.anycast",
          "path": [
            "is_anycast"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "factor.tor",
          "path": [
            "threat",
            "is_tor"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "factor.icloud_relay",
          "path": [
            "threat",
            "is_icloud_relay"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "factor.proxy",
          "path": [
            "threat",
            "is_proxy"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "factor.hosting",
          "path": [
            "threat",
            "is_datacenter"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "factor.anonymous",
          "path": [
            "threat",
            "is_anonymous"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "factor.attacker",
          "path": [
            "threat",
            "is_known_attacker"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "factor.abuse",
          "path": [
            "threat",
            "is_known_abuser"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "factor.threat",
          "path": [
            "threat",
            "is_threat"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "factor.bogon",
          "path": [
            "threat",
            "is_bogon"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipdata"
        },
        {
          "field": "info.blocklists",
          "path": [
            "threat",
            "blocklists"
          ],
          "type": "array",
          "access": "conditional",
          "dataset": "ipdata"
        }
      ]
    },
    "iphub_api": {
      "provider": "iphub",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "iphub"
        },
        {
          "field": "info.isp",
          "path": [
            "isp"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "iphub"
        },
        {
          "field": "geo.country",
          "path": [
            "countryCode"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "iphub"
        },
        {
          "field": "info.block_class",
          "path": [
            "block"
          ],
          "type": "count",
          "access": "observed_unverified",
          "dataset": "iphub"
        },
        {
          "field": "info.block_reason",
          "path": [
            "blockReason"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "iphub"
        },
        {
          "field": "factor.hosting",
          "path": [
            "proxyType",
            "hosting"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iphub"
        },
        {
          "field": "factor.proxy",
          "path": [
            "proxyType",
            "proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iphub"
        },
        {
          "field": "factor.relay",
          "path": [
            "proxyType",
            "relay"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iphub"
        },
        {
          "field": "factor.tor",
          "path": [
            "proxyType",
            "tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iphub"
        },
        {
          "field": "factor.cloud_gaming",
          "path": [
            "proxyType",
            "cloudGaming"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iphub"
        }
      ]
    },
    "iplocate_api": {
      "provider": "iplocate",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "asn",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "info.asn_org",
          "path": [
            "asn",
            "name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "info.company",
          "path": [
            "company",
            "name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "type.asn",
          "path": [
            "asn",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "type.company",
          "path": [
            "company",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "geo.country",
          "path": [
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "geo.asn_country",
          "path": [
            "asn",
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "geo.company_country",
          "path": [
            "company",
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "geo.region",
          "path": [
            "subdivision"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "geo.city",
          "path": [
            "city"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "geo.postal",
          "path": [
            "postal_code"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "geo.latitude",
          "path": [
            "latitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "geo.longitude",
          "path": [
            "longitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "geo.timezone",
          "path": [
            "time_zone"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "factor.anycast",
          "path": [
            "is_anycast"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "factor.satellite",
          "path": [
            "is_satellite"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "factor.abuse",
          "path": [
            "privacy",
            "is_abuser"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "factor.anonymous",
          "path": [
            "privacy",
            "is_anonymous"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "factor.bogon",
          "path": [
            "privacy",
            "is_bogon"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "factor.hosting",
          "path": [
            "privacy",
            "is_hosting"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "factor.icloud_relay",
          "path": [
            "privacy",
            "is_icloud_relay"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "factor.proxy",
          "path": [
            "privacy",
            "is_proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "factor.tor",
          "path": [
            "privacy",
            "is_tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iplocate"
        },
        {
          "field": "factor.vpn",
          "path": [
            "privacy",
            "is_vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "iplocate"
        }
      ]
    },
    "vpnapi_api": {
      "provider": "vpnapi",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "network",
            "autonomous_system_number"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "info.asn_org",
          "path": [
            "network",
            "autonomous_system_organization"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "geo.country",
          "path": [
            "location",
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "geo.continent",
          "path": [
            "location",
            "continent_code"
          ],
          "type": "continent",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "geo.region",
          "path": [
            "location",
            "region"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "geo.city",
          "path": [
            "location",
            "city"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "geo.latitude",
          "path": [
            "location",
            "latitude"
          ],
          "type": "decimal",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "geo.longitude",
          "path": [
            "location",
            "longitude"
          ],
          "type": "decimal",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "geo.timezone",
          "path": [
            "location",
            "time_zone"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "factor.vpn",
          "path": [
            "security",
            "vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "factor.proxy",
          "path": [
            "security",
            "proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "factor.tor",
          "path": [
            "security",
            "tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        },
        {
          "field": "factor.relay",
          "path": [
            "security",
            "relay"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "vpnapi"
        }
      ]
    },
    "abstract_api": {
      "provider": "abstract",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "ip_address"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "asn",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "info.asn_org",
          "path": [
            "asn",
            "name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "info.company",
          "path": [
            "company",
            "name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "type.asn",
          "path": [
            "asn",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "type.company",
          "path": [
            "company",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "geo.country",
          "path": [
            "location",
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "geo.continent",
          "path": [
            "location",
            "continent_code"
          ],
          "type": "continent",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "geo.region",
          "path": [
            "location",
            "region"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "geo.city",
          "path": [
            "location",
            "city"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "geo.postal",
          "path": [
            "location",
            "postal_code"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "geo.latitude",
          "path": [
            "location",
            "latitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "geo.longitude",
          "path": [
            "location",
            "longitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "geo.timezone",
          "path": [
            "timezone",
            "name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "factor.vpn",
          "path": [
            "security",
            "is_vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "factor.proxy",
          "path": [
            "security",
            "is_proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "factor.tor",
          "path": [
            "security",
            "is_tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "factor.hosting",
          "path": [
            "security",
            "is_hosting"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "factor.relay",
          "path": [
            "security",
            "is_relay"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "factor.mobile",
          "path": [
            "security",
            "is_mobile"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "abstract"
        },
        {
          "field": "factor.abuse",
          "path": [
            "security",
            "is_abuse"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "abstract"
        }
      ]
    },
    "virustotal_api": {
      "provider": "virustotal",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "data",
        "id"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "data",
            "attributes",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "virustotal"
        },
        {
          "field": "info.asn_org",
          "path": [
            "data",
            "attributes",
            "as_owner"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "virustotal"
        },
        {
          "field": "info.prefix",
          "path": [
            "data",
            "attributes",
            "network"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "virustotal"
        },
        {
          "field": "geo.reported_country",
          "path": [
            "data",
            "attributes",
            "country"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "virustotal"
        },
        {
          "field": "scores.reputation",
          "path": [
            "data",
            "attributes",
            "reputation"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "virustotal"
        },
        {
          "field": "info.analysis_date",
          "path": [
            "data",
            "attributes",
            "last_analysis_date"
          ],
          "type": "count",
          "access": "observed_unverified",
          "dataset": "virustotal"
        },
        {
          "field": "info.engine_malicious",
          "path": [
            "data",
            "attributes",
            "last_analysis_stats",
            "malicious"
          ],
          "type": "count",
          "access": "observed_unverified",
          "dataset": "virustotal"
        },
        {
          "field": "info.engine_suspicious",
          "path": [
            "data",
            "attributes",
            "last_analysis_stats",
            "suspicious"
          ],
          "type": "count",
          "access": "observed_unverified",
          "dataset": "virustotal"
        },
        {
          "field": "info.engine_undetected",
          "path": [
            "data",
            "attributes",
            "last_analysis_stats",
            "undetected"
          ],
          "type": "count",
          "access": "observed_unverified",
          "dataset": "virustotal"
        },
        {
          "field": "info.engine_harmless",
          "path": [
            "data",
            "attributes",
            "last_analysis_stats",
            "harmless"
          ],
          "type": "count",
          "access": "observed_unverified",
          "dataset": "virustotal"
        },
        {
          "field": "info.engine_timeout",
          "path": [
            "data",
            "attributes",
            "last_analysis_stats",
            "timeout"
          ],
          "type": "count",
          "access": "observed_unverified",
          "dataset": "virustotal"
        }
      ]
    },
    "otx_api": {
      "provider": "otx",
      "channel": "api",
      "lookupMode": "target",
      "identityPath": [
        "indicator"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "asn"
          ],
          "type": "asn_prefix",
          "access": "observed_unverified",
          "dataset": "otx"
        },
        {
          "field": "geo.country",
          "path": [
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "otx"
        },
        {
          "field": "geo.continent",
          "path": [
            "continent_code"
          ],
          "type": "continent",
          "access": "observed_unverified",
          "dataset": "otx"
        },
        {
          "field": "geo.region",
          "path": [
            "region"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "otx"
        },
        {
          "field": "geo.city",
          "path": [
            "city"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "otx"
        },
        {
          "field": "geo.latitude",
          "path": [
            "latitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "otx"
        },
        {
          "field": "geo.longitude",
          "path": [
            "longitude"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "otx"
        },
        {
          "field": "scores.reputation",
          "path": [
            "reputation"
          ],
          "type": "number",
          "access": "observed_unverified",
          "dataset": "otx"
        },
        {
          "field": "info.pulse_count",
          "path": [
            "pulse_info",
            "count"
          ],
          "type": "count",
          "access": "observed_unverified",
          "dataset": "otx"
        }
      ]
    },
    "ipinfo_web": {
      "provider": "ipinfo",
      "channel": "web",
      "lookupMode": "target",
      "identityPath": [
        "data",
        "ip"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "data",
            "asn",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "info.asn_org",
          "path": [
            "data",
            "asn",
            "name"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "type.asn",
          "path": [
            "data",
            "asn",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "type.company",
          "path": [
            "data",
            "company",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "geo.country",
          "path": [
            "data",
            "country"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "geo.city",
          "path": [
            "data",
            "city"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "geo.postal",
          "path": [
            "data",
            "postal"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "geo.timezone",
          "path": [
            "data",
            "timezone"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "geo.coordinate_pair",
          "path": [
            "data",
            "loc"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "factor.proxy",
          "path": [
            "data",
            "privacy",
            "proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "factor.vpn",
          "path": [
            "data",
            "privacy",
            "vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "factor.tor",
          "path": [
            "data",
            "privacy",
            "tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "factor.hosting",
          "path": [
            "data",
            "privacy",
            "hosting"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "factor.relay",
          "path": [
            "data",
            "privacy",
            "relay"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "geo.region",
          "path": [
            "data",
            "region"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "factor.mobile",
          "path": [
            "data",
            "is_mobile"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        },
        {
          "field": "factor.satellite",
          "path": [
            "data",
            "is_satellite"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipinfo"
        }
      ]
    },
    "ipregistry_web": {
      "provider": "ipregistry",
      "channel": "web",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "manual_only",
      "fields": [
        {
          "field": "info.asn",
          "path": [
            "connection",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "info.asn_org",
          "path": [
            "connection",
            "organization"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "type.connection",
          "path": [
            "connection",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "type.company",
          "path": [
            "company",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "geo.country",
          "path": [
            "location",
            "country",
            "code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "factor.proxy",
          "path": [
            "security",
            "is_proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "factor.tor",
          "path": [
            "security",
            "is_tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "factor.tor_exit",
          "path": [
            "security",
            "is_tor_exit"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "factor.vpn",
          "path": [
            "security",
            "is_vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "factor.hosting",
          "path": [
            "security",
            "is_cloud_provider"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "factor.abuse",
          "path": [
            "security",
            "is_abuser"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipregistry"
        },
        {
          "field": "factor.residential_proxy",
          "path": [
            "security",
            "is_residential_proxy"
          ],
          "type": "bool",
          "access": "conditional",
          "dataset": "ipregistry"
        }
      ]
    },
    "dbip_web": {
      "provider": "dbip",
      "channel": "web",
      "lookupMode": "self",
      "identityPath": [
        "ipAddress"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "geo.country",
          "path": [
            "countryCode"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "dbip"
        },
        {
          "field": "factor.crawler",
          "path": [
            "isCrawler"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "dbip"
        },
        {
          "field": "factor.proxy",
          "path": [
            "isProxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "dbip"
        },
        {
          "field": "scores.threat_level",
          "path": [
            "threatLevel"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "dbip"
        }
      ]
    },
    "ipwhois_web": {
      "provider": "ipwhois",
      "channel": "web",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "automated",
      "fields": [
        {
          "field": "geo.country",
          "path": [
            "country_code"
          ],
          "type": "country",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        },
        {
          "field": "geo.region",
          "path": [
            "region"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        },
        {
          "field": "geo.city",
          "path": [
            "city"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        },
        {
          "field": "network.asn",
          "path": [
            "connection",
            "asn"
          ],
          "type": "asn",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        },
        {
          "field": "network.org",
          "path": [
            "connection",
            "org"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        },
        {
          "field": "network.isp",
          "path": [
            "connection",
            "isp"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        },
        {
          "field": "type.company",
          "path": [
            "connection",
            "type"
          ],
          "type": "text",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        },
        {
          "field": "factor.proxy",
          "path": [
            "security",
            "proxy"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        },
        {
          "field": "factor.tor",
          "path": [
            "security",
            "tor"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        },
        {
          "field": "factor.vpn",
          "path": [
            "security",
            "vpn"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        },
        {
          "field": "factor.hosting",
          "path": [
            "security",
            "hosting"
          ],
          "type": "bool",
          "access": "observed_unverified",
          "dataset": "ipwhois"
        }
      ]
    },
    "ipok_web": {
      "provider": "ipok",
      "channel": "web",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "automated",
      "fields": [
        { "field": "geo.country", "path": ["country"], "type": "country", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "geo.region", "path": ["region"], "type": "text", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "geo.city", "path": ["city"], "type": "text", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "network.asn", "path": ["asn"], "type": "asn", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "network.org", "path": ["org"], "type": "text", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "network.isp", "path": ["isp"], "type": "text", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "type.company", "path": ["ipType"], "type": "text", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "type.usage", "path": ["usageType"], "type": "text", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "scores.risk", "path": ["risk"], "type": "percent", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "factor.proxy", "path": ["is_proxy"], "type": "bool", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "factor.vpn", "path": ["is_vpn"], "type": "bool", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "factor.tor", "path": ["is_tor"], "type": "bool", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "factor.hosting", "path": ["is_hosting"], "type": "bool", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "factor.residential_proxy", "path": ["is_residential_proxy"], "type": "bool", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "factor.mobile", "path": ["is_mobile"], "type": "bool", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "factor.spam", "path": ["is_spam"], "type": "bool", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "factor.abuse", "path": ["is_abuse"], "type": "bool", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "factor.bot", "path": ["is_bot"], "type": "bool", "access": "observed_unverified", "dataset": "ipok" },
        { "field": "factor.attacker", "path": ["is_attacker"], "type": "bool", "access": "observed_unverified", "dataset": "ipok" }
      ]
    },
    "ipxal_web": {
      "provider": "ipxal",
      "channel": "web",
      "lookupMode": "target",
      "identityPath": [
        "ip"
      ],
      "automation": "automated",
      "fields": [
        { "field": "geo.country", "path": ["country"], "type": "country", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "geo.city", "path": ["city"], "type": "text", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "geo.registered_country", "path": ["regCountry"], "type": "country", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "network.asn", "path": ["asn"], "type": "asn", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "network.org", "path": ["org"], "type": "text", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "type.usage", "path": ["ipType"], "type": "text", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "scores.risk", "path": ["risk"], "type": "percent", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "factor.proxy", "path": ["is_proxy"], "type": "bool", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "factor.hosting", "path": ["is_hosting"], "type": "bool", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "factor.vpn", "path": ["is_vpn"], "type": "bool", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "factor.tor", "path": ["is_tor"], "type": "bool", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "factor.crawler", "path": ["is_crawler"], "type": "bool", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "factor.attacker", "path": ["is_attacker"], "type": "bool", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "factor.residential_proxy", "path": ["is_residential_proxy"], "type": "bool", "access": "observed_unverified", "dataset": "ipxal" },
        { "field": "factor.spam", "path": ["is_spam"], "type": "bool", "access": "observed_unverified", "dataset": "ipxal" }
      ]
    }
  }
});
