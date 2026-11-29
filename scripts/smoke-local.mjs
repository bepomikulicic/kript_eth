// Runs against a disposable local Hardhat node and Patchboard server on port 4174.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
import { ContractFactory, JsonRpcProvider, parseEther } from "ethers";

const subtle = webcrypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const base = process.env.PATCHBOARD_BASE_URL || "http://127.0.0.1:4174";
const provider = new JsonRpcProvider(process.env.PATCHBOARD_RPC_URL || "http://127.0.0.1:8545");
const organizer = await provider.getSigner(0);
const reporter = await provider.getSigner(1);
const otherReporter = await provider.getSigner(2);
const organizerAddress = await organizer.getAddress();
const reporterAddress = await reporter.getAddress();
const otherReporterAddress = await otherReporter.getAddress();
const platformAddress = "0x5f0E9645e3d3c915a6f3dd9bF35806ac64B166fD";
const artifact = JSON.parse(await readFile("artifacts/contracts/BountyBoard.sol/BountyBoard.json", "utf8"));

async function post(path, payload) {
  const response = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const result = await response.json();
  assert.equal(response.status, 201, JSON.stringify(result));
  return result;
}

async function mine(wallet = reporter, address = reporterAddress) {
  const request = { reporter: address, timestamp: Date.now() };
  const response = await fetch(`${base}/api/reports/mine`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...request, signature: await wallet.signMessage(JSON.stringify(request)) }) });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  return result;
}

const deployed = await new ContractFactory(artifact.abi, artifact.bytecode, organizer).deploy(platformAddress);
await deployed.waitForDeployment();
const address = await deployed.getAddress();
await post("/api/platform", { address });

const keys = await subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
const publicKey = await subtle.exportKey("jwk", keys.publicKey);
const deadline = Math.floor(Date.now() / 1000) + 3600;
const fee = parseEther("0.05");
const tx = await deployed.createBounty("local://bounty/0", deadline, parseEther("1"), { value: parseEther("1.05") });
const createReceipt = await tx.wait();
const metadata = { id: 0, organizer: organizerAddress, title: "Smoke bounty", description: "Lokalni test", scope: "Testni ugovor", publicKey, txHash: createReceipt.hash };
await post("/api/bounties", { ...metadata, signature: await organizer.signMessage(JSON.stringify(metadata)) });
const state = await (await fetch(`${base}/api/state`)).json();
assert.equal(state.bounties[0].chain.reward, parseEther("1").toString());
assert.equal(state.bounties[0].chain.status, 0);

const comment = { bountyId: 0, author: reporterAddress, text: "Koji je dopušten opseg testiranja?" };
await post("/api/comments", { ...comment, signature: await reporter.signMessage(JSON.stringify(comment)) });
const comments = await (await fetch(`${base}/api/comments?bountyId=0`)).json();
assert.equal(comments.length, 1);
assert.equal(comments[0].text, comment.text);

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
async function encryptedReport(address, title, details) {
  const aesKey = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const plaintext = { reporter: address, title, details };
  const ciphertext = await subtle.encrypt({ name: "AES-GCM", iv }, aesKey, encoder.encode(JSON.stringify(plaintext)));
  const rawKey = await subtle.exportKey("raw", aesKey);
  const wrappedKey = await subtle.encrypt({ name: "RSA-OAEP" }, keys.publicKey, rawKey);
  return { plaintext, payload: { bountyId: 0, reporter: address, iv: b64(iv),
    wrappedKey: b64(wrappedKey), ciphertext: b64(ciphertext) } };
}
const { plaintext, payload } = await encryptedReport(reporterAddress, "Testna prijava", "Samo kriptirani detalji idu na poslužitelj.");
const ownPayload = { ...payload, reporter: organizerAddress };
const ownReport = await fetch(`${base}/api/reports`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...ownPayload, signature: await organizer.signMessage(JSON.stringify(ownPayload)) }),
});
assert.equal(ownReport.status, 403);
const signedReport = { ...payload, signature: await reporter.signMessage(JSON.stringify(payload)) };
const savedReport = await post("/api/reports", signedReport);
const pending = await mine();
assert.equal(pending.length, 1);
assert.equal(pending[0].status, "pending");
assert.equal(pending[0].reward, parseEther("1").toString());
const wrongRequest = { reporter: reporterAddress, timestamp: Date.now() };
const wrongMine = await fetch(`${base}/api/reports/mine`, { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...wrongRequest, signature: await organizer.signMessage(JSON.stringify(wrongRequest)) }) });
assert.equal(wrongMine.status, 403);
const { payload: otherPayload } = await encryptedReport(otherReporterAddress, "Druga prijava", "Drugi istraživač.");
const otherSavedReport = await post("/api/reports", { ...otherPayload,
  signature: await otherReporter.signMessage(JSON.stringify(otherPayload)) });

await (await deployed.stop(0)).wait();
const stoppedState = await (await fetch(`${base}/api/state`)).json();
assert.equal(stoppedState.bounties[0].chain.status, 3);
const lateReport = await fetch(`${base}/api/reports`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(signedReport),
});
assert.equal(lateReport.status, 409);

const publicInbox = await fetch(`${base}/api/reports?bountyId=0`);
assert.equal(publicInbox.status, 404);
const inboxRequest = { bountyId: 0, organizer: organizerAddress, timestamp: Date.now() };
const reporterAccess = await fetch(`${base}/api/reports/inbox`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...inboxRequest, signature: await reporter.signMessage(JSON.stringify(inboxRequest)) }),
});
assert.equal(reporterAccess.status, 403);
const inboxResponse = await fetch(`${base}/api/reports/inbox`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...inboxRequest, signature: await organizer.signMessage(JSON.stringify(inboxRequest)) }),
});
assert.equal(inboxResponse.status, 200);
const reports = await inboxResponse.json();
assert.equal(reports.length, 2);
assert.equal(JSON.stringify(reports).includes(plaintext.details), false);
const unwrapped = await subtle.decrypt({ name: "RSA-OAEP" }, keys.privateKey, Buffer.from(reports[0].wrappedKey, "base64"));
const importedAes = await subtle.importKey("raw", unwrapped, { name: "AES-GCM" }, false, ["decrypt"]);
const clear = await subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(reports[0].iv, "base64") }, importedAes, Buffer.from(reports[0].ciphertext, "base64"));
assert.deepEqual(JSON.parse(decoder.decode(clear)), plaintext);

const awardReceipt = await (await deployed.award(0, reporterAddress)).wait();
assert.equal(await provider.getBalance(platformAddress), fee);
assert.equal((await deployed.bounties(0)).status, 1n);
const awardedState = await (await fetch(`${base}/api/state`)).json();
assert.equal(awardedState.bounties[0].chain.status, 1);
const fallback = await mine();
assert.equal(fallback[0].status, "account_rewarded");
assert.equal(fallback[0].awardedAmount, parseEther("1").toString());
const notSelected = await mine(otherReporter, otherReporterAddress);
assert.equal(notSelected[0].status, "not_selected");
assert.equal(notSelected[0].awardedAmount, null);
const selection = { reportId: savedReport.id, bountyId: 0, organizer: organizerAddress, recipient: reporterAddress };
const wrongSelection = { ...selection, reportId: otherSavedReport.id };
const wrongAward = await fetch(`${base}/api/awards`, { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...wrongSelection, txHash: awardReceipt.hash,
    signature: await organizer.signMessage(JSON.stringify(wrongSelection)) }) });
assert.equal(wrongAward.status, 403);
await post("/api/awards", { ...selection, txHash: awardReceipt.hash,
  signature: await organizer.signMessage(JSON.stringify(selection)) });
const notification = await mine();
assert.equal(notification[0].status, "awarded");
assert.equal(notification[0].awardedAmount, parseEther("1").toString());
assert.equal(notification[0].txHash, awardReceipt.hash);
console.log("Smoke test prošao: prijava, isplata pune nagrade, provizija platformi i spremljena obavijest.");
