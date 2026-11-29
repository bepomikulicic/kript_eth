// Runs against a disposable local Hardhat node and Patchboard server on port 4174.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
import { ContractFactory, JsonRpcProvider, parseEther } from "ethers";

const subtle = webcrypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const base = "http://127.0.0.1:4174";
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
const organizer = await provider.getSigner(0);
const reporter = await provider.getSigner(1);
const organizerAddress = await organizer.getAddress();
const reporterAddress = await reporter.getAddress();
const artifact = JSON.parse(await readFile("artifacts/contracts/BountyBoard.sol/BountyBoard.json", "utf8"));

async function post(path, payload) {
  const response = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const result = await response.json();
  assert.equal(response.status, 201, JSON.stringify(result));
  return result;
}

const deployed = await new ContractFactory(artifact.abi, artifact.bytecode, organizer).deploy();
await deployed.waitForDeployment();
const address = await deployed.getAddress();
await post("/api/platform", { address });

const keys = await subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
const publicKey = await subtle.exportKey("jwk", keys.publicKey);
const deadline = Math.floor(Date.now() / 1000) + 3600;
const tx = await deployed.createBounty("local://bounty/0", deadline, { value: parseEther("1") });
await tx.wait();
const metadata = { id: 0, organizer: organizerAddress, title: "Smoke bounty", description: "Lokalni test", scope: "Testni ugovor", publicKey };
await post("/api/bounties", { ...metadata, signature: await organizer.signMessage(JSON.stringify(metadata)) });

const comment = { bountyId: 0, author: reporterAddress, text: "Koji je dopušten opseg testiranja?" };
await post("/api/comments", { ...comment, signature: await reporter.signMessage(JSON.stringify(comment)) });
const comments = await (await fetch(`${base}/api/comments?bountyId=0`)).json();
assert.equal(comments.length, 1);
assert.equal(comments[0].text, comment.text);

const aesKey = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
const iv = webcrypto.getRandomValues(new Uint8Array(12));
const plaintext = { reporter: reporterAddress, title: "Testna prijava", details: "Samo kriptirani detalji idu na poslužitelj." };
const ciphertext = await subtle.encrypt({ name: "AES-GCM", iv }, aesKey, encoder.encode(JSON.stringify(plaintext)));
const rawKey = await subtle.exportKey("raw", aesKey);
const wrappedKey = await subtle.encrypt({ name: "RSA-OAEP" }, keys.publicKey, rawKey);
const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const payload = { bountyId: 0, reporter: reporterAddress, iv: b64(iv), wrappedKey: b64(wrappedKey), ciphertext: b64(ciphertext) };
await post("/api/reports", { ...payload, signature: await reporter.signMessage(JSON.stringify(payload)) });

const reports = await (await fetch(`${base}/api/reports?bountyId=0`)).json();
assert.equal(reports.length, 1);
assert.equal(JSON.stringify(reports).includes(plaintext.details), false);
const unwrapped = await subtle.decrypt({ name: "RSA-OAEP" }, keys.privateKey, Buffer.from(reports[0].wrappedKey, "base64"));
const importedAes = await subtle.importKey("raw", unwrapped, { name: "AES-GCM" }, false, ["decrypt"]);
const clear = await subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(reports[0].iv, "base64") }, importedAes, Buffer.from(reports[0].ciphertext, "base64"));
assert.deepEqual(JSON.parse(decoder.decode(clear)), plaintext);

await (await deployed.award(0, reporterAddress)).wait();
assert.equal((await deployed.bounties(0)).status, 1n);
console.log("Smoke test prošao: deploy, bounty, javni komentar, kriptirana prijava, dešifriranje i isplata.");
