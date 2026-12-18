# Dependency review

The candidate targets Node.js 24.15 through 24.x and uses its built-in SQLite, crypto, HTTP and test modules. No runtime, database binary, third-party library or model weights are bundled in the source archive.

| Locked dependency | Purpose | Declared license | Review |
| --- | --- | --- | --- |
| js-tiktoken 1.0.21 | Local o200k token estimates | MIT | Upstream license checked. Review tokenizer data terms before bundling the data. |
| base64-js 1.5.1 | Transitive decoding dependency | MIT | Package contains a license file, copyright 2014 Jameson Little. Retain the notice if redistributing. |

Use the lockfile and disable lifecycle scripts. See [third-party notices](../THIRD_PARTY_NOTICES) for the MIT texts. Everwick itself remains [UNLICENSED](../LICENSE). A lockfile and license metadata do not replace a vulnerability audit. Provider terms and custom adapters are outside this inventory.
