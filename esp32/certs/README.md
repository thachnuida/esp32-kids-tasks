# HTTPS Trust Roots

`x509_crt_bundle` contains public CA subject names and keys generated from
the Mozilla CA export at https://curl.se/ca/cacert.pem using Espressif's
ESP-IDF v4.4.7 `gen_crt_bundle.py`. Generated on 2026-10-26 with 118 roots.

Update with `../scripts/update_ca_bundle.ps1` and rebuild the firmware.
Source and license information: https://curl.se/docs/caextract.html

No private keys, device API keys, or server credentials are stored here.