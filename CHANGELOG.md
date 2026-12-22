## 0.1.0 (2026-12-22)

### Features

* **nag:** migrate to cdk-nag 3 and its policy validation ([932ab36](https://github.com/aws-samples/sample-devcontainer-factory/commit/932ab367d2fda95314f48f2baff55a0ebbf874ac))
* **warehouse:** log to an existing bucket that the user names ([7e98d56](https://github.com/aws-samples/sample-devcontainer-factory/commit/7e98d565c2e0b9d0d11adab9ad9edb4809d2f931))

### Bug Fixes

* **deps:** align constructs and cdk cli with aws-cdk-lib ([beb7ac0](https://github.com/aws-samples/sample-devcontainer-factory/commit/beb7ac0c407b34acbdfd5f4be1ae4c5f220d1a38))
* **deps:** update cross-spawn and diff in the lockfile ([961d1e4](https://github.com/aws-samples/sample-devcontainer-factory/commit/961d1e47b89d450af0a2bb4f4c853e6f48a9b5e8))
* **devcontainer:** install with npm ci ([678c9db](https://github.com/aws-samples/sample-devcontainer-factory/commit/678c9db7e5857a2ed9e758c806e28a2f9d7949f1))
* **devcontainer:** stop rewriting package.json on attach ([612b318](https://github.com/aws-samples/sample-devcontainer-factory/commit/612b318bf3395974bd4305890332612ac62194ac))
* **devcontainer:** use the node feature 2 and pin node 24 ([61636bc](https://github.com/aws-samples/sample-devcontainer-factory/commit/61636bce5bc0dfb312ec451d21b48143da429135))
* **pipeline:** stop the build role from reading the source bucket ([20cca78](https://github.com/aws-samples/sample-devcontainer-factory/commit/20cca78bceecca1f6bbfb0388e544656d1bd49db))
* **pipeline:** take the registry host suffix from the partition ([f1da457](https://github.com/aws-samples/sample-devcontainer-factory/commit/f1da45708d620f7bf7f35cca92689fe10be264b3))
* **pre-commit:** use the project's cdk and bump the semgrep hook ([0246bb3](https://github.com/aws-samples/sample-devcontainer-factory/commit/0246bb3f666ac1ec862e0ece79427b764c5ac1c9))
* **release:** do not expire released images after 30 days ([bb9e4f6](https://github.com/aws-samples/sample-devcontainer-factory/commit/bb9e4f6e43a6bee2431d6f1b7b75ca74ae1caaf2))
* **warehouse:** always create the features repository ([ecb1d2b](https://github.com/aws-samples/sample-devcontainer-factory/commit/ecb1d2b9d500fe5d81e92c1c19f1dea9264e581c))
* **warehouse:** expire untagged images after 7 days ([dc11b9d](https://github.com/aws-samples/sample-devcontainer-factory/commit/dc11b9d48ba671bfa4f820e1858f82d75b390ebe))
* **warehouse:** expire untagged images in the feature repositories ([ed06f17](https://github.com/aws-samples/sample-devcontainer-factory/commit/ed06f17cc5c3bb593eee2d869874322524c36745))
* **warehouse:** keep every published feature version ([9fc0d9c](https://github.com/aws-samples/sample-devcontainer-factory/commit/9fc0d9c487230d27cf35e7c87a3436c9c71e3b30))
* **warehouse:** make image tags immutable except latest and dev-* ([4eb2c54](https://github.com/aws-samples/sample-devcontainer-factory/commit/4eb2c5421b12d2e70d81ee611388ba3c40cbd2c9))
* **warehouse:** protect the stack from deletion ([6085ddb](https://github.com/aws-samples/sample-devcontainer-factory/commit/6085ddb5e815143e51ad4c89054fbc4f2d09baa7))
* **warehouse:** remove replaced versions and delete markers ([26d3711](https://github.com/aws-samples/sample-devcontainer-factory/commit/26d371195975339530095b459098e25ca55e6441))
* **warehouse:** stop the buckets from logging into themselves ([35706a6](https://github.com/aws-samples/sample-devcontainer-factory/commit/35706a652d5f9f8c38d1b4cfa1611c6215654ac8))
