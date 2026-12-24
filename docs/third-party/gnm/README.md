# GNM Head preview assets

Source: https://github.com/google/GNM at commit
`69a73d4e70c0daacdb2af9e71cc8e52260868781` (2026-12-24 inspection).
Copyright 2026 Google LLC. Apache-2.0; license included alongside this file.

Dispike generates the mesh palette using `scripts/export-gnm-heads.py`.
The mesh coordinates are modified to face +X with a neck-relative origin.
Three deterministic shapes and four sampled expressions are baked from GNM Head
v4; full PCA weights are not shipped to the browser. The manifest records the
source, identities, seeds and SHA-256 of each generated asset.

This preview supports generic heads, expressions and saved director framing.
It does not fit uploaded photographs, reconstruct hair/clothing/textures,
perform full body tracking, or synthesize speech/lip sync. The browser loads only
the selected palette assets, with bounded data validation and retry on failure.
Saved actors store palette version, preset, expression and intensity.

GNM is an actively evolving research dependency: pin the source and assets,
review each upgrade, and benchmark fitting separately before adding a worker.
The first preview uses existing Three.js and React dependencies and adds no npm
runtime dependencies. Actual Python inference is an offline asset build step.
