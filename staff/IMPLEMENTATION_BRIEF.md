# Staff console implementation brief

- **Users and context:** verified AzylGo employees and reviewers entering through the dedicated `staff.azylgo.pl` Cloudflare Access application. External helpers, lawyers and NGO accounts remain on the public `/profesjonalista` surface.
- **Job:** see only the operational areas granted by current application capabilities, inspect authoritative queue/dossier/governance data, and complete only actions exposed by a reviewed `/api/v2/internal/*` or `/api/v2/work/*` contract.
- **Primary next action:** open the first authorized area that requires attention. No navigation item or action is inferred from a role name.
- **Trust boundary:** Cloudflare Access proves the edge identity; `/api/v2/internal/session` maps it to an active staff identity and returns capabilities without email or account data. Every resource endpoint remains responsible for capability, assignment/grant/JIT and qualification checks.
- **Safety and privacy:** no dossier narrative or document content appears on the global overview. Lists use opaque resource identifiers and bounded operational metadata. Audit metadata is not rendered by default. No unsupported mutation is represented as successful or enabled.
- **States:** identity loading, authorized, empty capability set, capability blocked, endpoint unavailable, recoverable network/server error, empty data and loaded data. Mutations add saving/conflict/success only when a real contract exists.
- **Pattern:** the existing AzylGo workspace shell, semantic palette, bordered list rows and persistent inline states. One dominant action is reserved for a real operational command.
- **Mobile/accessibility/localization:** stacked 360 px layout, native links/buttons/select, visible focus, 44 px targets, logical CSS properties, reduced motion, route-aware `aria-current`, live loading/error feedback, full 13-locale catalog and locale-driven `lang`/`dir`.
- **Validation:** exact route and endpoint map, capability navigation, API transport/error states, catalog parity, no inline UI copy, semantic landmarks/focus, and a real `vite build --config vite.staff.config.ts` artifact.
