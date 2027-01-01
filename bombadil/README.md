# Bombadil Property-Based Tests

Local property-based UI testing setup using [`@antithesishq/bombadil`](https://github.com/antithesishq/bombadil) (`v0.9.0`).

## Quick Start

1. Start the local web application (in one terminal):

   ```sh
   vp run web#dev
   ```

   Optionally start local API emulators in another terminal (`pnpm run emulate`). Without `emulate`, the app logs a dev warning and returns inline `devCode` for OTP verification.

2. Run a single setup check:

   ```sh
   mkdir -p bombadil-traces
   ./node_modules/.bin/bombadil browser test --headless --time-limit 30s \
     --output-path bombadil-traces/check.bin \
     http://localhost:3000 bombadil/specification.ts
   ```

3. Run a bounded fuzzing campaign:

   ```sh
   mkdir -p bombadil-traces
   ./node_modules/.bin/bombadil browser fuzz --headless \
     --time-limit-fuzz 2m --time-limit-run 30s \
     --output-path bombadil-traces/fuzz.bin \
     http://localhost:3000 bombadil/specification.ts
   ```

4. Inspect or replay a trace:

   ```sh
   ./node_modules/.bin/bombadil trace bombadil-traces/check.bin
   ./node_modules/.bin/bombadil browser inspect --no-open bombadil-traces/check.bin
   ./node_modules/.bin/bombadil browser test --headless \
     --reproduce bombadil-traces/check.bin \
     --output-path bombadil-traces/replay.bin \
     http://localhost:3000 bombadil/specification.ts
   ```

## Installed Agent Skills

Bombadil skill stubs are installed in `.agents/skills/`:

- `fuzzing-with-bombadil`
- `writing-bombadil-specifications`
- `investigating-bombadil-failures`

Each stub delegates to the version-matched guide shipped inside the installed package:

```sh
./node_modules/.bin/bombadil skill show writing-specifications
./node_modules/.bin/bombadil skill show fuzzing
./node_modules/.bin/bombadil skill show investigating-failures
```
