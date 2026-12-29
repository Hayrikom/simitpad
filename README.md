# SimitPad

A small token launchpad on **GIWA Sepolia** (chain 91342), built with `@ammora-protocol/sdk` 0.4.4.
Create a token, buy and sell on its Ammora bonding curve, and graduate it into an Ammora pool.

Testnet only. Independent community build, not an official Ammora product.

## Run

```
npm install
npm run dev
```

## Deploy

Import the repository in Vercel. It detects Vite: build command `npm run build`, output folder `dist`.

## How it works

- `src/chain.js`: every chain read and transaction, all through the Ammora SDK
- `src/main.js`: pages and forms
- Tokens launch on Ammora's reviewed template (Config #6), so its trade-fee recipients apply.
- No private keys, no server. Each transaction is previewed, then signed in the user's own wallet.
