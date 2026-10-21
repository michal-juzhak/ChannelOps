# Channel Ops

A local browser tool for packing texture channels, adding alpha, and extracting channels as grayscale PNGs. Open `index.html` alongside the `vendor/` folder, or serve the repository as a static website. No server, uploads, CDN, or installation is needed to use it.

## Image handling

- PNG processing preserves raw 8-bit samples, including RGB beneath zero or low alpha. PNG input and output bypass canvas, colour-profile conversion, and alpha premultiplication. Previews may look different because browsers display colour and transparency normally.
- Grayscale, grayscale-alpha, RGB, RGBA, and indexed PNGs are supported. Lower-bit grayscale values expand to 8-bit. 16-bit PNGs are rejected with an explicit message instead of silently losing precision; convert them to 8-bit before use.
- Other image formats use the browser's decoder and canvas, so the raw-channel guarantee applies only to PNGs. All exports are 8-bit RGBA PNGs.
- Add Alpha uses the mask's red channel and the base image's dimensions. Custom Pack uses the first occupied slot in R/G/B/A order. Different-sized sources use nearest-neighbour resizing so sampling does not blend independent channel values. Empty RGB slots default to 0; an empty alpha slot defaults to 255.
- PROCESS snapshots the selected files and options. Edits made while it runs apply to the next job; concurrent runs are blocked.
- Unpack All produces four downloads. Allow multiple downloads when your browser asks. A separate `ORM` filename token enables AO/Roughness/Metallic labels; ordinary names such as `normal.png` retain R/G/B labels.

## Development and testing

Node.js 22 or newer and Microsoft Edge are required for the browser regression checks:

```sh
npm ci
npm run build
npm test
```

Set `BROWSER_CHANNEL=chrome` to use an installed Google Chrome instead. The tests open the actual page, upload generated PNG fixtures, download and decode the results, and check channel preservation, naming, resizing, in-flight edits, repeat-run blocking, error recovery, and keyboard handling.

`png-codec.js` wraps the pinned `fast-png` codec. `npm run build` regenerates the committed `vendor/png-codec.js`; commit the bundle whenever its source or dependencies change. Publish `index.html` and the `vendor/` folder together. Third-party licenses are in `vendor/LICENSES.txt`.
