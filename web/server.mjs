import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Contract, JsonRpcProvider, isAddress, verifyMessage } from "ethers";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));
const projectRoot = resolve(root, "..");
const dataDir = join(projectRoot, ".local-data");
const dataFile = process.env.PATCHBOARD_DATA_FILE ? resolve(process.env.PATCHBOARD_DATA_FILE) : join(dataDir, "app.json");
const port = Number(process.env.PORT || 4173);
const empty = () => ({ contractAddress: null, bounties: [], reports: [], comments: [] });
const chain = new JsonRpcProvider("http://127.0.0.1:8545");
const boardAbi = ["function bounties(uint256) view returns (address organizer, uint256 reward, uint64 deadline, uint8 status, string metadataURI)"];

async function load() {
  if (!existsSync(dataFile)) return empty();
  return JSON.parse(await readFile(dataFile, "utf8"));
}

async function save(data) {
  await mkdir(dataDir, { recursive: true });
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
  ["/ethers.js", [join(projectRoot, "node_modules/ethers/dist/ethers.umd.min.js"), "text/javascript; charset=utf-8"]],
  ["/contract-artifact", [join(projectRoot, "artifacts/contracts/BountyBoard.sol/BountyBoard.json"), "application/json; charset=utf-8"]],
]);

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (req.method === "GET" && url.pathname === "/api/state") {
      const data = await load();
      return json(res, 200, { contractAddress: data.contractAddress, bounties: data.bounties });
    }
    if (req.method === "POST" && url.pathname === "/api/platform") {
      const input = await body(req);
      if (!isAddress(input.address)) return json(res, 400, { error: "Neispravna adresa ugovora." });
      if (await chain.getCode(input.address) === "0x") return json(res, 400, { error: "Ugovor nije postavljen na lokalnu mrežu." });
      const data = await load();
      if (data.contractAddress && data.contractAddress.toLowerCase() !== input.address.toLowerCase()) {
        return json(res, 409, { error: "Platforma je već postavljena." });
      }
      data.contractAddress = input.address;
      await save(data);
      return json(res, 201, { address: input.address });
    }
    if (req.method === "POST" && url.pathname === "/api/bounties") {
      const input = await body(req);
      if (!Number.isSafeInteger(input.id) || input.id < 0 || !isAddress(input.organizer) ||
          typeof input.title !== "string" || input.title.length < 3 || input.title.length > 100 ||
          typeof input.description !== "string" || input.description.length > 2000 ||
          typeof input.scope !== "string" || input.scope.length > 1000 ||
          typeof input.publicKey !== "object" || input.publicKey?.kty !== "RSA" ||
          typeof input.signature !== "string") {
        return json(res, 400, { error: "Neispravni podaci natječaja." });
      }
      const data = await load();
      if (data.bounties.some((item) => item.id === input.id)) return json(res, 409, { error: "Natječaj već postoji." });
      const signed = JSON.stringify({ id: input.id, organizer: input.organizer, title: input.title,
        description: input.description, scope: input.scope, publicKey: input.publicKey });
      if (verifyMessage(signed, input.signature).toLowerCase() !== input.organizer.toLowerCase()) {
        return json(res, 403, { error: "Potpis organizatora nije valjan." });
      }
      const onchain = await new Contract(data.contractAddress, boardAbi, chain).bounties(input.id);
      if (onchain.organizer.toLowerCase() !== input.organizer.toLowerCase() || onchain.metadataURI !== `local://bounty/${input.id}`) {
        return json(res, 403, { error: "Natječaj se ne podudara s ugovorom." });
      }
      const bounty = { id: input.id, organizer: input.organizer, title: input.title, description: input.description,
        scope: input.scope, publicKey: input.publicKey, createdAt: new Date().toISOString() };
      data.bounties.push(bounty);
      await save(data);
      return json(res, 201, bounty);
    }
    if (req.method === "POST" && url.pathname === "/api/reports") {
      const input = await body(req);
      const validBase64 = (value) => typeof value === "string" && value.length > 0 && value.length < 65_000 && /^[A-Za-z0-9+/=]+$/.test(value);
      if (!Number.isSafeInteger(input.bountyId) || !validBase64(input.iv) || !validBase64(input.wrappedKey) || !validBase64(input.ciphertext) ||
          !isAddress(input.reporter) || typeof input.signature !== "string") {
        return json(res, 400, { error: "Neispravni kriptirani podaci." });
      }
      const data = await load();
      if (!data.bounties.some((item) => item.id === input.bountyId)) return json(res, 404, { error: "Natječaj ne postoji." });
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
    if (req.method === "GET" && url.pathname === "/api/reports") {
      const bountyId = Number(url.searchParams.get("bountyId"));
      const data = await load();
      return json(res, 200, data.reports.filter((report) => report.bountyId === bountyId));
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
