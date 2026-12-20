# Hosted template catalog

The hosted edition reuses the upstream Apache-2.0 template engine, bundle hash
verification, bounded downloads and archive validation. No new dependencies.

`templates/dispike-publication.json` and its SHA-256 lock are a reviewed release
snapshot of the public OpenDesign template catalog. Only visible Chinese and
English entries are included. Original author and source links are retained.
Preview and bundle URLs remain on their original upstream service; no ownership
or additional media license is claimed. The software license does not imply
that contributor media has the same license.

Hosted refresh rereads this snapshot and never follows the changing upstream
channel. Corrupt snapshots fail closed to the repository/built-in fallback.
Custom account templates and explicit legacy template IDs remain available.

Canvas import downloads and checks the original bundle hash and size. Models are
rebound only for new imports, to the available Dispike account catalog. Unsupported
modes (music, sound effects, lip-sync, multiple references) retain their original
settings and are reported for manual adjustment. Import never starts generation.
Reference cases without a creation prompt remain preview only. A successful
import or mock mapping check is not a successful paid-generation test.

## Update and rollback

1. Run `node --experimental-strip-types scripts/stage-hosted-templates.ts`.
   This writes candidates only under `.verify/template-candidate`, never production.
2. Review publication diff, visibility, localization, attribution, trusted media
   origins, bundle locks and execution compatibility. Verify all new/changed bundles.
3. Promote both reviewed candidate files into `templates/`, run targeted catalog
   and import tests plus repository core checks, and ship through CI/release.
4. If validation fails, keep the current release. Rollback reverts the publication
   and lock together (or the release); it never alters user templates or projects.
