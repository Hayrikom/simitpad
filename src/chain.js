import { createPublicClient, createWalletClient, custom, http, erc20Abi, parseAbi, encodeFunctionData, getAbiItem } from 'viem';
import { giwaSepolia } from 'viem/chains';
import {
  AmmoraV4LaunchCurveClient, ammoraLaunchFactoryV4Abi, buildCreateAmmoraV4Launch, classifyAmmoraV4ExactInputFill,
  getAmmoraV4ConfigAtBlock, giwaSepoliaAutoRouteDeployment, parseAmmoraV4LaunchCreatedReceipt,
} from '@ammora-protocol/sdk';

const { launch, tokens } = giwaSepoliaAutoRouteDeployment.contracts;
export const EXPLORER = 'https://sepolia-explorer.giwa.io';
// Launch templates in order of preference: WETH quote, concentrated graduation, terms pinned by hash.
// A template's owner can disable it, so the next one takes over.
const TEMPLATES = [
  { id: 10n, hash: '0xec0f91c5bf2943454abdc139170e5ea204a38fc1e102541a6a27224ec881a293' },
  { id: 67n, hash: '0x9acfccb1cc2199326cce2696c3b82cf15903f066fa99b011286f5e327bc420f9' },
];
let reviewed = null; // the template shown in the last preview
const SLIPPAGE_BPS = 200;
const wethAbi = parseAbi(['function deposit() payable']);
const launchEvent = getAbiItem({ abi: ammoraLaunchFactoryV4Abi, name: 'LaunchCreated' });

export const pub = createPublicClient({ chain: giwaSepolia, transport: http(undefined, { retryCount: 4 }), batch: { multicall: true }, cacheTime: 0 });
const curveClient = (curve) => new AmmoraV4LaunchCurveClient(pub, curve, { launchFactory: launch.factory, feePolicy: launch.feePolicy });

export const readMeta = (uri) => {
  try {
    if (!uri.startsWith('data:application/json,')) return {};
    const m = JSON.parse(decodeURIComponent(uri.slice(uri.indexOf(',') + 1)));
    return { description: typeof m.description === 'string' ? m.description.slice(0, 280) : '', app: m.app };
  } catch { return {}; }
};

// The public RPC has several nodes, and some lag a few seconds behind a fresh transaction.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function patiently(fn, retryIf = () => true, tries = 6) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) { if (i >= tries || !retryIf(e)) throw e; await sleep(1500); }
  }
}

/* ---------- reads ---------- */
const logsIn = async (fromBlock, toBlock, args) => {
  try {
    return await pub.getLogs({ address: launch.factory, event: launchEvent, args, fromBlock, toBlock });
  } catch (e) {
    if (toBlock - fromBlock < 1000n) throw e; // not a range problem
    const mid = (fromBlock + toBlock) / 2n;
    return [...await logsIn(fromBlock, mid, args), ...await logsIn(mid + 1n, toBlock, args)];
  }
};
const toLaunch = (l) => ({ token: l.args.token, curve: l.args.curve, creator: l.args.creator, block: l.blockNumber, meta: readMeta(l.args.metadataURI) });

/** Newest launches first; walks back in time until there are enough. */
export async function recentLaunches(limit = 12) {
  let to = await pub.getBlockNumber();
  const out = [];
  for (let i = 0; i < 12 && out.length < limit && to > giwaSepoliaAutoRouteDeployment.startBlock; i++) {
    const from = to > 9999n ? to - 9999n : 0n;
    out.push(...(await logsIn(from, to)).reverse().map(toLaunch));
    to = from - 1n;
  }
  return out.slice(0, limit);
}

export async function tokenInfo(token) {
  const c = { address: token, abi: erc20Abi };
  const [name, symbol, decimals] = await Promise.all(['name', 'symbol', 'decimals'].map((functionName) => pub.readContract({ ...c, functionName })));
  return { name, symbol, decimals };
}

export async function progress(curve) {
  return curveClient(curve).getMigrationProgressAtBlock(await pub.getBlockNumber());
}

/** Loads one curve and proves that it came from Ammora's factory. */
export const loadCurve = (curve, user) => patiently(() => readCurve(curve, user), (e) => /returned no data/.test(e?.message ?? ''));
async function readCurve(curve, user) {
  const block = await pub.getBlockNumber();
  const c = curveClient(curve);
  const [state, prog, factoryToken] = await Promise.all([
    c.getStateAtBlock(block), c.getMigrationProgressAtBlock(block),
    pub.readContract({ address: launch.factory, abi: ammoraLaunchFactoryV4Abi, functionName: 'tokenForCurve', args: [curve] }),
  ]);
  if (factoryToken.toLowerCase() !== state.baseToken.toLowerCase()) throw new Error('This curve was not created by Ammora.');
  if (state.quoteToken.toLowerCase() !== tokens.wrappedNative.toLowerCase()) throw new Error('This curve does not trade against WETH, so SimitPad cannot trade it.');
  const info = await tokenInfo(state.baseToken);
  const bal = (address) => pub.readContract({ address, abi: erc20Abi, functionName: 'balanceOf', args: [user] });
  const balances = user ? await Promise.all([pub.getBalance({ address: user }), bal(tokens.wrappedNative), bal(state.baseToken)]) : null;
  return { state, prog, info, balances };
}

export async function launchConfig() {
  const block = await pub.getBlockNumber();
  for (const { id, hash } of TEMPLATES) {
    const entry = await getAmmoraV4ConfigAtBlock(pub, launch.configRegistry, id, block);
    if (entry.enabled && entry.configHash.toLowerCase() === hash) { reviewed = { id, config: entry.config }; return entry.config; }
  }
  throw new Error('No launch template is open right now, so launching is paused.');
}

/* ---------- wallet ---------- */
let account = null;
export const user = () => account;
const wallet = () => createWalletClient({ account, chain: giwaSepolia, transport: custom(window.ethereum) });

export async function connect(silent = false) {
  if (!window.ethereum) { if (silent) return null; throw new Error('No wallet found. Install MetaMask or open this page in a wallet browser.'); }
  const list = await window.ethereum.request({ method: silent ? 'eth_accounts' : 'eth_requestAccounts' });
  account = list[0] ?? null;
  if (account && !silent) await ensureChain();
  return account;
}

async function ensureChain() {
  const id = `0x${giwaSepolia.id.toString(16)}`;
  const current = () => window.ethereum.request({ method: 'eth_chainId' });
  if (Number(await current()) === giwaSepolia.id) return;
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: id }] });
  } catch (e) {
    if (e?.code === 4001) throw e;
    await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: id, chainName: 'GIWA Sepolia', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://sepolia-rpc.giwa.io'], blockExplorerUrls: [EXPLORER] }] });
  }
  if (Number(await current()) !== giwaSepolia.id) throw new Error('Switch your wallet to GIWA Sepolia to continue.');
}

async function send(tx, label, onStep) {
  await ensureChain();
  onStep(`${label}: confirm in your wallet`);
  await patiently(() => pub.call({ account, to: tx.to, data: tx.data, value: tx.value }), () => true, 4); // fails here, not in the wallet
  const hash = await wallet().sendTransaction({ to: tx.to, data: tx.data, value: tx.value ?? 0n });
  onStep(`${label}: waiting for the block`);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`${label} failed on chain.`);
  await sleep(2000);
  return receipt;
}

/* ---------- writes ---------- */
export async function createToken({ name, symbol, description }, onStep) {
  if (!reviewed) throw new Error('Preview the launch first.');
  const { id, config } = reviewed;
  const uri = `data:application/json,${encodeURIComponent(JSON.stringify({ name, symbol, description, app: 'SimitPad' }))}`;
  const tx = buildCreateAmmoraV4Launch({ name, symbol, metadataURI: uri, creatorMetadataURI: uri, tokenDecimals: config.tokenDecimals }, id, config.poolCreationFee);
  const receipt = await send({ to: launch.factory, ...tx }, 'Create token', onStep);
  return { ...parseAmmoraV4LaunchCreatedReceipt(receipt, launch.factory), hash: receipt.transactionHash };
}

export async function quote(curve, amount, sell) {
  const q = await curveClient(curve).quoteExactInput(amount, sell);
  return { ...q, minOut: (q.amountOut * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n, fill: classifyAmmoraV4ExactInputFill(q, sell) };
}

export async function trade(curve, amount, sell, reviewedMin, onStep) {
  const token = sell ? (await curveClient(curve).getState()).baseToken : tokens.wrappedNative;
  const read = (functionName, args) => pub.readContract({ address: token, abi: erc20Abi, functionName, args });
  const balance = await read('balanceOf', [account]);
  if (balance < amount) {
    if (sell) throw new Error('You do not have that many tokens.');
    await send({ to: token, data: encodeFunctionData({ abi: wethAbi }), value: amount - balance }, 'Wrap ETH', onStep);
  }
  if (await read('allowance', [account, curve]) < amount) {
    await send({ to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [curve, amount] }) }, 'Approve exact amount', onStep);
  }
  const { fill } = await quote(curve, amount, sell);
  if (fill.kind === 'terminal-dust' || fill.kind === 'partial') throw new Error('The curve cannot fill this amount. Try a smaller one.');
  const plan = await curveClient(curve).planSwapExactInput({
    includedAmountIn: amount, baseForQuote: sell, allowPartialFill: fill.allowPartialFill, slippageBps: SLIPPAGE_BPS,
    recipient: account, deadline: BigInt(Math.floor(Date.now() / 1000) + 600),
  });
  if (plan.quote.minimumAmountOut < reviewedMin) throw new Error('The price moved since your preview. Preview the trade again.');
  return send(plan.transaction, sell ? 'Sell' : 'Buy', onStep);
}

export async function graduate(curve, onStep) {
  const plan = await curveClient(curve).planMigrate();
  return send(plan.transaction, 'Graduate', onStep);
}
