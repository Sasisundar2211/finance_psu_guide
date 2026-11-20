# D59 on the image-led homepage — development integration

Base is homepage candidate 7a8538117ad0bdf5eaae8f841f36c8c7ed79975a, itself descended from required original-image candidate 4bc76627c532afa4453b550c452a6339150bdb92. The six reviewed D59 commits from 22b42adaf5f99b4abfea08a9bad5b79fd95870ff were integrated separately. The documentation append conflict was resolved by retaining both the score-cancellation directive and D59 decision. No payment behavior was redesigned.

Homepage HTML/CSS, client image manifest and student directory are byte-identical to the homepage candidate. Reviewed payment migration/rollback and reconciliation module are byte-identical to 22b42ad. Score cancellation remains enforced by tests. D62 was not integrated.

Validation: 1,134 JS tests, 458 SQL tests, 73 tooling tests passed. No hosted genuine TEST order/capture/webhook is claimed. The DEV function replacement was read back as the expected repaired body; it was not reapplied. Production 0025 is unapplied. A fresh read-only production backup and local restore/up-down-up rehearsal passed on 9 November; its external manifest must still be fresh at the actual migration gate.

Isolated TEST project finance-psu-d59-test has development Auth/least-privilege Worker/D32 settings configured. They require guarded redeployment before runtime acceptance. Razorpay TEST key pair, webhook secret and reconciliation token remain owner inputs. R2-backed access fixtures require private development storage. Automatic refund-based entitlement revocation is unsupported. No paid plans, LIVE activation, issuer change, PR merge, production deployment or schema mutation was performed.

The historical D59 preflight remains unchanged and is not approved for this integrated SHA/base. Release guards must be separately pinned/reviewed only after the homepage is accepted and genuine provider evidence exists. Do not run old release/migration scripts against this branch to bypass that refusal.
