# Vanguard-Cut project formats

Status: architecture contract for a future persistence implementation. This document
does not claim that import/export is already implemented.

## 1. Shared project model

Both file formats contain the same versioned project document defined by
`www/src/core/project-model.mjs`. The extension changes the storage envelope, not
the editing semantics.

The document identifies itself with:
- `format: "vanguard-cut"`
- `schemaVersion: 1`
- Stable project, sequence, track, clip and media asset IDs.

Schema migrations must be explicit. Unknown major schema versions must be rejected
with a useful compatibility message; unknown optional fields should be preserved when
round-tripping where possible.

## 2. .vcut — working document

A `.vcut` file is UTF-8 JSON containing the project document. Media is external and
is never embedded.

Media records should include:
- Stable `id` and media kind.
- Original display name.
- A path/URI reference and optional relative path.
- Duration, dimensions, frame rate, audio metadata and file size when known.
- Optional content checksum for relink verification.

Paths are references, not authority to access arbitrary locations. Platform adapters
must use native file pickers/URI grants and validate access. If a source moves, the
editor offers a relink workflow using asset identity and optional checksums.

## 3. .vcutpkg — portable package

A `.vcutpkg` is a ZIP-compatible archive. The first version uses this logical layout:

```text
Project.vcutpkg
├── manifest.json
├── project.vcut
└── media/
    ├── video/
    ├── audio/
    └── images/
```

Optional folders may be added in later compatible revisions for fonts, thumbnails,
waveforms, proxies and generated assets. Only resources explicitly selected for
inclusion are copied. The package manifest lists every included file and its role.

### Manifest v1

```json
{
  "format": "vanguard-cut-package",
  "packageVersion": 1,
  "projectDocument": "project.vcut",
  "createdAt": "ISO-8601 timestamp",
  "files": [
    {
      "path": "media/video/source-001.mp4",
      "role": "source-media",
      "mediaAssetId": "stable-media-id",
      "size": 123456,
      "sha256": "hex-encoded-sha256"
    }
  ]
}
```

The example values are illustrative. Real exports must write actual sizes and SHA-256
checksums. Paths use forward slashes, are relative to the archive root and are unique.

## 4. Safety and integrity requirements

- Reject absolute paths, drive-letter paths, parent traversal segments and duplicate
  normalized paths.
- Reject symbolic links and unsupported archive entry types.
- Enforce configurable limits for total uncompressed size, entry count and individual
  file size before extraction.
- Stream extraction and checksum calculation; do not buffer large video files wholly
  in memory.
- Verify every listed file's size and SHA-256 before marking the package as imported.
- Reject missing manifest/project document and malformed or unsupported versions.
- Extract into an app-controlled temporary directory, then atomically move into the
  project workspace after validation.
- Never execute content from a package. Treat fonts, images, metadata and project JSON
  as untrusted input.
- A failed import must clean up its temporary extraction and leave existing projects
  untouched.

## 5. User workflows

### Save working project
Save the project document as `.vcut`. Keep media in its existing location. On another
device, missing media is expected until the user relinks it or imports a package.

### Package for transfer or backup
Create a `.vcutpkg` from a snapshot of the project and the resources selected for
inclusion. Show the estimated package size and available storage before copying.
Do not change original media or the open project's source paths.

### Open package
Validate the archive and manifest, extract safely, verify checksums, then open the
embedded `.vcut` document. Preserve stable media asset IDs and remap paths to the
extracted package resources.

## 6. Cross-platform behavior

Windows and Android must read/write the same logical formats. File access differs by
platform:
- Windows uses native file dialogs and filesystem paths behind the Electron boundary.
- Android uses Storage Access Framework/content URIs and persisted URI permissions
  where supported; avoid assuming every URI is a filesystem path.

A project saved as `.vcut` on one platform must open on the other with missing-media
relinking where the original source is not available. A complete `.vcutpkg` should
transfer with its included media and retain editability on both platforms.

## 7. Implementation status

Specified, not implemented:
- `.vcut` file picker, save/load and autosave.
- `.vcutpkg` ZIP creation, validation, import and extraction.
- Relink UI and checksum verification.
- Windows and Android persistence adapters.
