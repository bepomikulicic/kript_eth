import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Contract, Interface, JsonRpcProvider, getAddress, isAddress, isHexString, verifyMessage } from "ethers";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));
const projectRoot = resolve(root, "..");
const dataDir = join(projectRoot, ".local-data");
const network = process.env.PATCHBOARD_NETWORK || "local";
if (!["local", "sepolia"].includes(network)) throw new Error("PATCHBOARD_NETWORK mora biti local ili sepolia.");
const chainId = network === "sepolia" ? 11155111 : 31337;
const dataFile = process.env.PATCHBOARD_DATA_FILE ? resolve(process.env.PATCHBOARD_DATA_FILE) :
  join(dataDir, network === "sepolia" ? "app-sepolia.json" : "app.json");
const port = Number(process.env.PORT || 4173);
const publicBase = (process.env.PATCHBOARD_PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, "");
const metadataPrefix = network === "sepolia" ? `${publicBase}/api/metadata/` : "local://bounty/";
const feeRecipient = getAddress(process.env.PATCHBOARD_FEE_RECIPIENT || "0x5f0E9645e3d3c915a6f3dd9bF35806ac64B166fD");
const feeBps = 500;
const rpcUrl = process.env.PATCHBOARD_RPC_URL || (network === "sepolia" ? process.env.SEPOLIA_RPC_URL : "http://127.0.0.1:8545");
if (!rpcUrl) throw new Error("Za Sepoliju postavi PATCHBOARD_RPC_URL ili SEPOLIA_RPC_URL.");
const empty = () => ({ contractAddress: null, bounties: [], reports: [], comments: [], awards: [] });
const chain = new JsonRpcProvider(rpcUrl);
const boardAbi = [
  "function bounties(uint256) view returns (address organizer, uint256 reward, uint64 deadline, uint8 status, string metadataURI)",
  "function feeRecipient() view returns (address)",
  "function FEE_BPS() view returns (uint256)",
  "event BountyCreated(uint256 indexed id, address indexed organizer, uint256 reward, uint64 deadline, string metadataURI)",
  "event BountyAwarded(uint256 indexed id, address indexed recipient, uint256 reward)",
];
const boardInterface = new Interface(boardAbi);

async function assertChain() {
  if ((await chain.getNetwork()).chainId !== BigInt(chainId)) throw new Error(`RPC nije spojen na ${network} (chain ID ${chainId}).`);
}

async function load() {
  if (!existsSync(dataFile)) return empty();
  return JSON.parse(await readFile(dataFile, "utf8"));
}

async function save(data) {
  await mkdir(dirname(dataFile), { recursive: true });
  await writeFile(dataFile, JSON.stringify(data, null, 2));
}

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

async function body(req) {
  let value = "";
  for await (const chunk of req) {
    value += chunk;
    if (value.length > 80_000) throw new Error("Prijava je prevelika (maksimalno 80 KB).");
  }
  return JSON.parse(value);
}

const files = new Map([
  ["/", [join(root, "index.html"), "text/html; charset=utf-8"]],
  ["/app.js", [join(root, "app.js"), "text/javascript; charset=utf-8"]],
  ["/style.css", [join(root, "style.css"), "text/css; charset=utf-8"]],
  ["/discussion.css", [join(root, "discussion.css"), "text/css; charset=utf-8"]],
  ["/details.css", [join(root, "details.css"), "text/css; charset=utf-8"]],
  ["/ethers.js", [join(projectRoot, "node_modules/ethers/dist/ethers.umd.min.js"), "text/javascript; charset=utf-8"]],
  ["/contract-artifact", [join(projectRoot, "artifacts/contracts/BountyBoard.sol/BountyBoard.json"), "application/json; charset=utf-8"]],
]);

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (req.method === "GET" && url.pathname === "/api/config") {
      return json(res, 200, { network, chainId, feeRecipient, feeBps, metadataPrefix });
    }
    if (req.method === "GET" && url.pathname.startsWith("/api/metadata/")) {
      const rawId = url.pathname.slice("/api/metadata/".length);
      const id = Number(rawId);
      if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(id)) return json(res, 404, { error: "Natječaj ne postoji." });
      const bounty = (await load()).bounties.find((item) => item.id === id);
      if (!bounty) return json(res, 404, { error: "Natječaj ne postoji." });
      return json(res, 200, { id, organizer: bounty.organizer, name: bounty.title,
        description: bounty.description, scope: bounty.scope, publicKey: bounty.publicKey });
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      try { await assertChain(); }
      catch (error) { if (!error.message?.startsWith("RPC nije spojen")) { /* Node may be offline. */ } else throw error; }
      const data = await load();
      let staleContract = false;
      if (data.contractAddress) {
        try {
          staleContract = await chain.getCode(data.contractAddress) === "0x";
          if (!staleContract) {
            try {
              const existing = new Contract(data.contractAddress, boardAbi, chain);
              staleContract = (await existing.feeRecipient()).toLowerCase() !== feeRecipient.toLowerCase() ||
                Number(await existing.FEE_BPS()) !== feeBps;
            } catch { staleContract = true; }
          }
        }
        catch { /* The local chain may be temporarily unavailable. */ }
      }
      const board = data.contractAddress && !staleContract ? new Contract(data.contractAddress, boardAbi, chain) : null;
      const bounties = await Promise.all(data.bounties.map(async (bounty) => {
        if (!board) return { ...bounty, chain: null };
        try {
          const onchain = await board.bounties(bounty.id);
          if (onchain.organizer.toLowerCase() !== bounty.organizer.toLowerCase()) return { ...bounty, chain: null };
          return { ...bounty, chain: {
            reward: onchain.reward.toString(), deadline: Number(onchain.deadline), status: Number(onchain.status),
          } };
        } catch {
          return { ...bounty, chain: null };
        }
      }));
      return json(res, 200, { contractAddress: data.contractAddress, staleContract, bounties });
    }
    if (req.method === "POST" && url.pathname === "/api/platform") {
      await assertChain();
      const input = await body(req);
      if (!isAddress(input.address)) return json(res, 400, { error: "Neispravna adresa ugovora." });
      if (await chain.getCode(input.address) === "0x") return json(res, 400, { error: "Ugovor nije postavljen na odabranu mrežu." });
      const candidate = new Contract(input.address, boardAbi, chain);
      try {
        if ((await candidate.feeRecipient()).toLowerCase() !== feeRecipient.toLowerCase() ||
            Number(await candidate.FEE_BPS()) !== feeBps) {
          return json(res, 400, { error: "Ugovor ima drugog primatelja ili iznos provizije." });
        }
      } catch { return json(res, 400, { error: "Adresa nije novi BountyBoard ugovor." }); }
      const data = await load();
      if (data.contractAddress && data.contractAddress.toLowerCase() !== input.address.toLowerCase()) {
        return json(res, 409, { error: "Platforma je već postavljena." });
      }
      data.contractAddress = input.address;
      await save(data);
      return json(res, 201, { address: input.address });
    }
    if (req.method === "POST" && url.pathname === "/api/bounties") {
      await assertChain();
      const input = await body(req);
      if (!Number.isSafeInteger(input.id) || input.id < 0 || !isAddress(input.organizer) ||
          typeof input.title !== "string" || input.title.length < 3 || input.title.length > 100 ||
          typeof input.description !== "string" || input.description.length > 2000 ||
          typeof input.scope !== "string" || input.scope.length > 1000 ||
          typeof input.publicKey !== "object" || input.publicKey?.kty !== "RSA" ||
          !isHexString(input.txHash, 32) || typeof input.signature !== "string") {
        return json(res, 400, { error: "Neispravni podaci natječaja." });
      }
      const data = await load();
      if (data.bounties.some((item) => item.id === input.id)) return json(res, 409, { error: "Natječaj već postoji." });
      const signed = JSON.stringify({ id: input.id, organizer: input.organizer, title: input.title,
        description: input.description, scope: input.scope, publicKey: input.publicKey, txHash: input.txHash });
      if (verifyMessage(signed, input.signature).toLowerCase() !== input.organizer.toLowerCase()) {
        return json(res, 403, { error: "Potpis organizatora nije valjan." });
      }
      const onchain = await new Contract(data.contractAddress, boardAbi, chain).bounties(input.id);
      if (onchain.organizer.toLowerCase() !== input.organizer.toLowerCase() || onchain.metadataURI !== `${metadataPrefix}${input.id}`) {
        return json(res, 403, { error: "Natječaj se ne podudara s ugovorom." });
      }
      const receipt = await chain.getTransactionReceipt(input.txHash);
      const created = receipt?.logs.filter((log) => log.address.toLowerCase() === data.contractAddress?.toLowerCase())
        .map((log) => { try { return boardInterface.parseLog(log); } catch { return null; } })
        .find((event) => event?.name === "BountyCreated" && Number(event.args.id) === input.id &&
          event.args.organizer.toLowerCase() === input.organizer.toLowerCase());
      if (receipt?.status !== 1 || receipt.to?.toLowerCase() !== data.contractAddress?.toLowerCase() || !created) {
        return json(res, 409, { error: "Objava natječaja nije potvrđena na ugovoru." });
      }
      const bounty = { id: input.id, organizer: input.organizer, title: input.title, description: input.description,
        scope: input.scope, publicKey: input.publicKey, createdBlock: receipt.blockNumber,
        createdAt: new Date().toISOString() };
      data.bounties.push(bounty);
      await save(data);
      return json(res, 201, bounty);
    }
    if (req.method === "POST" && url.pathname === "/api/reports") {
      await assertChain();
      const input = await body(req);
      const validBase64 = (value) => typeof value === "string" && value.length > 0 && value.length < 65_000 && /^[A-Za-z0-9+/=]+$/.test(value);
      if (!Number.isSafeInteger(input.bountyId) || !validBase64(input.iv) || !validBase64(input.wrappedKey) || !validBase64(input.ciphertext) ||
          !isAddress(input.reporter) || typeof input.signature !== "string") {
        return json(res, 400, { error: "Neispravni kriptirani podaci." });
      }
      const data = await load();
      const bounty = data.bounties.find((item) => item.id === input.bountyId);
      if (!bounty) return json(res, 404, { error: "Natječaj ne postoji." });
      if (input.reporter.toLowerCase() === bounty.organizer.toLowerCase()) {
        return json(res, 403, { error: "Ne možeš prijaviti vlastiti natječaj." });
      }
      const signed = JSON.stringify({ bountyId: input.bountyId, reporter: input.reporter, iv: input.iv,
        wrappedKey: input.wrappedKey, ciphertext: input.ciphertext });
      if (verifyMessage(signed, input.signature).toLowerCase() !== input.reporter.toLowerCase()) {
        return json(res, 403, { error: "Potpis prijavitelja nije valjan." });
      }
      const onchain = await new Contract(data.contractAddress, boardAbi, chain).bounties(input.bountyId);
      if (Number(onchain.status) !== 0 || Number(onchain.deadline) < Date.now() / 1000) {
        return json(res, 409, { error: "Natječaj više nije otvoren." });
      }
      const report = { id: crypto.randomUUID(), bountyId: input.bountyId, iv: input.iv,
        wrappedKey: input.wrappedKey, ciphertext: input.ciphertext, reporter: input.reporter,
        createdAt: new Date().toISOString() };
      data.reports.push(report);
      await save(data);
      return json(res, 201, { id: report.id });
    }
    if (req.method === "POST" && url.pathname === "/api/reports/inbox") {
      const input = await body(req);
      if (!Number.isSafeInteger(input.bountyId) || input.bountyId < 0 || !isAddress(input.organizer) ||
          !Number.isSafeInteger(input.timestamp) || Math.abs(Date.now() - input.timestamp) > 300_000 ||
          typeof input.signature !== "string") {
        return json(res, 400, { error: "Neispravan zahtjev za prijave." });
      }
      const data = await load();
      const bounty = data.bounties.find((item) => item.id === input.bountyId);
      if (!bounty) return json(res, 404, { error: "Natječaj ne postoji." });
      const signed = JSON.stringify({ bountyId: input.bountyId, organizer: input.organizer, timestamp: input.timestamp });
      let signer;
      try { signer = verifyMessage(signed, input.signature); } catch { /* Invalid signature. */ }
      if (bounty.organizer.toLowerCase() !== input.organizer.toLowerCase() ||
          signer?.toLowerCase() !== bounty.organizer.toLowerCase()) {
        return json(res, 403, { error: "Samo organizator može dohvatiti prijave." });
      }
      return json(res, 200, data.reports.filter((report) => report.bountyId === input.bountyId));
    }
    if (req.method === "POST" && url.pathname === "/api/awards") {
      await assertChain();
      const input = await body(req);
      if (typeof input.reportId !== "string" || !Number.isSafeInteger(input.bountyId) || input.bountyId < 0 ||
          !isAddress(input.organizer) || !isAddress(input.recipient) || !isHexString(input.txHash, 32) ||
          typeof input.signature !== "string") {
        return json(res, 400, { error: "Neispravni podaci o isplati." });
      }
      const data = await load();
      const report = data.reports.find((item) => item.id === input.reportId && item.bountyId === input.bountyId);
      const bounty = data.bounties.find((item) => item.id === input.bountyId);
      if (!report || !bounty) return json(res, 404, { error: "Prijava ili natječaj ne postoji." });
      const signed = JSON.stringify({ reportId: input.reportId, bountyId: input.bountyId,
        organizer: input.organizer, recipient: input.recipient });
      let signer;
      try { signer = verifyMessage(signed, input.signature); } catch { /* Invalid signature. */ }
      if (signer?.toLowerCase() !== bounty.organizer.toLowerCase() ||
          input.organizer.toLowerCase() !== bounty.organizer.toLowerCase() ||
          input.recipient.toLowerCase() !== report.reporter.toLowerCase()) {
        return json(res, 403, { error: "Potpis ili primatelj isplate nije valjan." });
      }
      const receipt = await chain.getTransactionReceipt(input.txHash);
      if (!receipt || receipt.status !== 1 || receipt.to?.toLowerCase() !== data.contractAddress?.toLowerCase()) {
        return json(res, 409, { error: "Isplata nije potvrđena na ugovoru." });
      }
      const awarded = receipt.logs.filter((log) => log.address.toLowerCase() === data.contractAddress.toLowerCase())
        .map((log) => { try { return boardInterface.parseLog(log); } catch { return null; } })
        .find((event) => event?.name === "BountyAwarded" && Number(event.args.id) === input.bountyId &&
          event.args.recipient.toLowerCase() === input.recipient.toLowerCase());
      if (!awarded) return json(res, 409, { error: "Transakcija ne isplaćuje ovu prijavu." });
      data.awards ??= [];
      const previous = data.awards.find((item) => item.bountyId === input.bountyId);
      if (previous) {
        if (previous.reportId === input.reportId && previous.txHash.toLowerCase() === input.txHash.toLowerCase()) {
          return json(res, 200, previous);
        }
        return json(res, 409, { error: "Isplata je već povezana s drugom prijavom." });
      }
      const award = { reportId: input.reportId, bountyId: input.bountyId, recipient: input.recipient,
        reward: awarded.args.reward.toString(), txHash: input.txHash, createdAt: new Date().toISOString() };
      data.awards.push(award);
      await save(data);
      return json(res, 201, award);
    }
    if (req.method === "POST" && url.pathname === "/api/reports/mine") {
      const input = await body(req);
      if (!isAddress(input.reporter) || !Number.isSafeInteger(input.timestamp) ||
          Math.abs(Date.now() - input.timestamp) > 300_000 || typeof input.signature !== "string") {
        return json(res, 400, { error: "Neispravan zahtjev za moje prijave." });
      }
      const signed = JSON.stringify({ reporter: input.reporter, timestamp: input.timestamp });
      let signer;
      try { signer = verifyMessage(signed, input.signature); } catch { /* Invalid signature. */ }
      if (signer?.toLowerCase() !== input.reporter.toLowerCase()) {
        return json(res, 403, { error: "Samo prijavitelj može vidjeti status svojih prijava." });
      }
      const data = await load();
      const reports = data.reports.filter((report) => report.reporter.toLowerCase() === input.reporter.toLowerCase());
      const board = data.contractAddress ? new Contract(data.contractAddress, boardAbi, chain) : null;
      const chainState = new Map();
      await Promise.all([...new Set(reports.map((report) => report.bountyId))].map(async (id) => {
        try {
          const bounty = data.bounties.find((item) => item.id === id);
          const onchain = await board.bounties(id);
          if (onchain.organizer.toLowerCase() !== bounty.organizer.toLowerCase()) return;
          let payout = null;
          if (Number(onchain.status) === 1) {
            const events = await board.queryFilter(board.filters.BountyAwarded(id), bounty.createdBlock ?? 0, "latest");
            const event = events.at(-1);
            if (event) payout = { recipient: event.args.recipient, reward: event.args.reward.toString(), txHash: event.transactionHash };
          }
          chainState.set(id, { status: Number(onchain.status), reward: onchain.reward.toString(),
            deadline: Number(onchain.deadline), payout });
        } catch { /* The local chain may have been restarted. */ }
      }));
      const mine = reports.map((report) => {
        const bounty = data.bounties.find((item) => item.id === report.bountyId);
        const onchain = chainState.get(report.bountyId);
        const recorded = (data.awards || []).find((item) => item.bountyId === report.bountyId);
        let status = "pending";
        let awardedAmount = null;
        let txHash = null;
        if (!onchain) status = "unknown";
        else if (onchain.status === 1) {
          if (recorded) {
            status = recorded.reportId === report.id ? "awarded" : "not_selected";
            if (status === "awarded") { awardedAmount = recorded.reward; txHash = recorded.txHash; }
          } else if (onchain.payout?.recipient.toLowerCase() === report.reporter.toLowerCase()) {
            status = "account_rewarded";
            awardedAmount = onchain.payout.reward;
            txHash = onchain.payout.txHash;
          } else status = "not_selected";
        } else if (onchain.status === 2 || onchain.deadline < Date.now() / 1000) status = "not_selected";
        return { id: report.id, bountyId: report.bountyId, bountyTitle: bounty?.title || `Natječaj #${report.bountyId}`,
          createdAt: report.createdAt, status, reward: onchain?.reward || null, awardedAmount, txHash };
      });
      return json(res, 200, mine);
    }
    if (req.method === "POST" && url.pathname === "/api/comments") {
      const input = await body(req);
      if (!Number.isSafeInteger(input.bountyId) || !isAddress(input.author) ||
          typeof input.text !== "string" || input.text.trim().length < 2 || input.text.length > 1000 ||
          typeof input.signature !== "string") {
        return json(res, 400, { error: "Neispravan komentar." });
      }
      const data = await load();
      if (!data.bounties.some((item) => item.id === input.bountyId)) return json(res, 404, { error: "Natječaj ne postoji." });
      const signed = JSON.stringify({ bountyId: input.bountyId, author: input.author, text: input.text });
      if (verifyMessage(signed, input.signature).toLowerCase() !== input.author.toLowerCase()) {
        return json(res, 403, { error: "Potpis komentara nije valjan." });
      }
      const comment = { id: crypto.randomUUID(), bountyId: input.bountyId, author: input.author,
        text: input.text.trim(), createdAt: new Date().toISOString() };
      data.comments ??= [];
      data.comments.push(comment);
      await save(data);
      return json(res, 201, comment);
    }
    if (req.method === "GET" && url.pathname === "/api/comments") {
      const bountyId = Number(url.searchParams.get("bountyId"));
      const data = await load();
      return json(res, 200, (data.comments || []).filter((comment) => comment.bountyId === bountyId));
    }
    if (req.method === "GET" && files.has(url.pathname)) {
      const [path, contentType] = files.get(url.pathname);
      const content = await readFile(path);
      res.writeHead(200, { "Content-Type": contentType });
      return res.end(content);
    }
    json(res, 404, { error: "Nije pronađeno." });
  } catch (error) {
    json(res, 500, { error: error.message || "Greška poslužitelja." });
  }
}).listen(port, () => console.log(`Bug bounty aplikacija: http://localhost:${port}`));
