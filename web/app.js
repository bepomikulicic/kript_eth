const { ethers } = window;
const $ = (selector) => document.querySelector(selector);
const enc = new TextEncoder();
const dec = new TextDecoder();
let state = { contractAddress: null, bounties: [] };
let provider, signer, account, contract, artifact;

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove("show"), 5000);
}

async function api(path, options) {
  const response = await fetch(path, options);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "Zahtjev nije uspio.");
  return value;
}

function post(path, value) {
  return api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
}

function toBase64(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

async function getArtifact() {
  if (!artifact) artifact = await api("/contract-artifact");
  return artifact;
}

async function connect() {
  if (!window.ethereum) throw new Error("Instaliraj MetaMask ili drugi Ethereum novčanik.");
  provider = new ethers.BrowserProvider(window.ethereum);
  await provider.send("eth_requestAccounts", []);
  signer = await provider.getSigner();
  account = await signer.getAddress();
  const network = await provider.getNetwork();
  if (network.chainId !== 31337n) throw new Error("Prebaci novčanik na lokalni Hardhat (chain ID 31337).");
  $("#connectButton").textContent = `${account.slice(0, 6)}…${account.slice(-4)}`;
  await load();
  return signer;
}

async function requireWallet() {
  return signer || connect();
}

async function load() {
  state = await api("/api/state");
  contract = state.contractAddress && provider ? new ethers.Contract(state.contractAddress, (await getArtifact()).abi, signer) : null;
  $("#deployBox").hidden = Boolean(state.contractAddress);
  await render();
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

async function render() {
  const list = $("#bountyList");
  const select = $("#reportBounty");
  list.replaceChildren();
  select.replaceChildren(new Option("Odaberi natječaj", ""));
  $("#emptyBounties").hidden = state.bounties.length > 0;
  $("#bountyCount").textContent = `${state.bounties.length} natječaja`;
  for (const bounty of [...state.bounties].reverse()) {
    let onchain;
    if (contract) {
      try { onchain = await contract.bounties(bounty.id); } catch { /* Network not connected yet. */ }
    }
    const card = element("article", "bounty-card");
    const top = element("div", "card-top");
    const status = Number(onchain?.status ?? 0);
    top.append(element("span", "card-status", ["● OTVOREN", "● ISPLAĆEN", "● VRAĆEN"][status]), element("span", "card-id", `#${bounty.id}`));
    card.append(top, element("h3", "", bounty.title), element("p", "", bounty.description));
    const meta = element("div", "card-meta");
    const reward = element("div");
    reward.append(element("small", "", "NAGRADA"), element("strong", "", onchain ? `${ethers.formatEther(onchain.reward)} ETH` : "Spoji novčanik"));
    const deadline = element("div");
    deadline.append(element("small", "", "ROK"), element("strong", "", onchain ? new Date(Number(onchain.deadline) * 1000).toLocaleDateString("hr-HR") : "—"));
    meta.append(reward, deadline);
    card.append(meta);
    const actions = element("div", "card-actions");
    const discussion = element("button", "refund", "Rasprava");
    discussion.onclick = () => showDiscussion(bounty);
    actions.append(discussion);
    if (status === 0) {
      const report = element("button", "", "Prijavi ranjivost");
      report.onclick = () => { select.value = String(bounty.id); $("#prijava").scrollIntoView({ behavior: "smooth" }); };
      actions.append(report);
    }
    if (account?.toLowerCase() === bounty.organizer.toLowerCase()) {
      const inbox = element("button", "", "Vidi prijave");
      inbox.onclick = () => showReports(bounty);
      actions.append(inbox);
      if (status === 0 && onchain && Number(onchain.deadline) < Date.now() / 1000) {
        const refund = element("button", "refund", "Vrati nagradu");
        refund.onclick = () => refundBounty(bounty.id);
        actions.append(refund);
      }
    }
    card.append(actions);
    list.append(card);
    if (status === 0) select.add(new Option(bounty.title, String(bounty.id)));
  }
}

async function showDiscussion(bounty) {
  $("#discussionSection").hidden = false;
  $("#discussionTitle").textContent = `Rasprava: ${bounty.title}`;
  $("#commentForm input[name='bountyId']").value = String(bounty.id);
  const comments = await api(`/api/comments?bountyId=${bounty.id}`);
  const list = $("#comments");
  list.replaceChildren();
  if (!comments.length) list.append(element("p", "", "Još nema komentara. Postavi prvo javno pitanje."));
  for (const comment of comments) {
    const card = element("article", "comment-card");
    card.append(element("small", "", `${comment.author.slice(0, 6)}…${comment.author.slice(-4)} · ${new Date(comment.createdAt).toLocaleString("hr-HR")}`), element("p", "", comment.text));
    list.append(card);
  }
  $("#discussionSection").scrollIntoView({ behavior: "smooth" });
}

async function submitComment(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  await requireWallet();
  const bountyId = Number(data.get("bountyId"));
  const text = String(data.get("text")).trim();
  const payload = { bountyId, author: account, text };
  await post("/api/comments", { ...payload, signature: await signer.signMessage(JSON.stringify(payload)) });
  form.querySelector("textarea").value = "";
  const bounty = state.bounties.find((item) => item.id === bountyId);
  await showDiscussion(bounty);
  toast("Javni komentar je objavljen.");
}

async function deployPlatform() {
  await requireWallet();
  if (state.contractAddress) return;
  const { abi, bytecode } = await getArtifact();
  const factory = new ethers.ContractFactory(abi, bytecode, signer);
  toast("Potvrdi postavljanje ugovora u novčaniku...");
  const deployed = await factory.deploy();
  await deployed.waitForDeployment();
  await post("/api/platform", { address: await deployed.getAddress() });
  toast("Ugovor je postavljen na lokalnu mrežu.");
  await load();
}

async function createBounty(event) {
  event.preventDefault();
  const form = event.currentTarget;
  await requireWallet();
  if (!contract) throw new Error("Najprije postavi BountyBoard ugovor.");
  const data = new FormData(form);
  const title = String(data.get("title")).trim();
  const description = String(data.get("description")).trim();
  const scope = String(data.get("scope")).trim();
  const deadline = Math.floor(new Date(String(data.get("deadline"))).getTime() / 1000);
  if (!Number.isFinite(deadline) || deadline <= Date.now() / 1000) throw new Error("Rok mora biti u budućnosti.");
  const keys = await crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
  const publicKey = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const privateKey = await crypto.subtle.exportKey("jwk", keys.privateKey);
  const id = Number(await contract.nextBountyId());
  toast("Potvrdi polaganje nagrade u novčaniku...");
  const tx = await contract.createBounty(`local://bounty/${id}`, deadline, { value: ethers.parseEther(String(data.get("reward"))) });
  const receipt = await tx.wait();
  const eventLog = receipt.logs.map((log) => { try { return contract.interface.parseLog(log); } catch { return null; } }).find((log) => log?.name === "BountyCreated");
  const createdId = Number(eventLog.args.id);
  localStorage.setItem(`patchboard-key-${createdId}`, JSON.stringify(privateKey));
  const metadata = { id: createdId, organizer: account, title, description, scope, publicKey };
  await post("/api/bounties", { ...metadata, signature: await signer.signMessage(JSON.stringify(metadata)) });
  form.reset();
  toast("Natječaj je objavljen. Sačuvaj ovaj preglednik za čitanje prijava.");
  await load();
}

async function submitReport(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  await requireWallet();
  const bountyId = Number(data.get("bountyId"));
  const bounty = state.bounties.find((item) => item.id === bountyId);
  if (!bounty) throw new Error("Odaberi valjan natječaj.");
  const publicKey = await crypto.subtle.importKey("jwk", bounty.publicKey, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const aesKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const report = { reporter: account, title: String(data.get("title")).trim(), details: String(data.get("details")).trim() };
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, enc.encode(JSON.stringify(report)));
  const rawKey = await crypto.subtle.exportKey("raw", aesKey);
  const wrappedKey = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, publicKey, rawKey);
  const payload = { bountyId, reporter: account, iv: toBase64(iv), wrappedKey: toBase64(wrappedKey), ciphertext: toBase64(ciphertext) };
  const saved = await post("/api/reports", { ...payload, signature: await signer.signMessage(JSON.stringify(payload)) });
  form.reset();
  toast(`Prijava ${saved.id.slice(0, 8)} je kriptirana i poslana.`);
}

async function showReports(bounty) {
  await requireWallet();
  if (account.toLowerCase() !== bounty.organizer.toLowerCase()) throw new Error("Samo organizator može čitati prijave.");
  const stored = localStorage.getItem(`patchboard-key-${bounty.id}`);
  if (!stored) throw new Error("Privatni ključ za ovaj natječaj nije u ovom pregledniku.");
  const key = await crypto.subtle.importKey("jwk", JSON.parse(stored), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
  const reports = await api(`/api/reports?bountyId=${bounty.id}`);
  const onchain = await contract.bounties(bounty.id);
  const status = Number(onchain.status);
  const canAward = status === 0 && Number(onchain.deadline) >= Date.now() / 1000;
  const inbox = $("#inbox");
  inbox.replaceChildren();
  $("#inboxSection").hidden = false;
  if (!canAward) {
    const message = status === 1 ? "Nagrada za ovaj natječaj već je isplaćena."
      : status === 2 ? "Nagrada za ovaj natječaj vraćena je organizatoru."
      : "Rok za isplatu nagrade je istekao.";
    inbox.append(element("p", "inbox-notice", message));
  }
  if (!reports.length) inbox.append(element("p", "", "Za ovaj natječaj još nema prijava."));
  for (const encrypted of reports) {
    try {
      const rawKey = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, key, fromBase64(encrypted.wrappedKey));
      const aesKey = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["decrypt"]);
      const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(encrypted.iv) }, aesKey, fromBase64(encrypted.ciphertext));
      const report = JSON.parse(dec.decode(plaintext));
      const card = element("article", "inbox-card");
      if (report.reporter?.toLowerCase() !== encrypted.reporter.toLowerCase()) throw new Error("Adresa u prijavi se ne podudara s potpisom.");
      card.append(element("small", "", `${bounty.title} · ${new Date(encrypted.createdAt).toLocaleString("hr-HR")}`), element("h3", "", report.title), element("p", "", report.details), element("small", "", `Prijavitelj: ${encrypted.reporter}`));
      if (canAward) {
        const award = element("button", "button button-primary", "Isplati nagradu");
        award.onclick = () => awardBounty(bounty.id, encrypted.reporter);
        card.append(award);
      }
      inbox.append(card);
    } catch {
      inbox.append(element("p", "", "Jednu prijavu nije moguće dešifrirati."));
    }
  }
  $("#inboxSection").scrollIntoView({ behavior: "smooth" });
}

async function awardBounty(id, recipient) {
  await requireWallet();
  if (!ethers.isAddress(recipient)) throw new Error("Neispravna adresa prijavitelja.");
  toast("Potvrdi isplatu u novčaniku...");
  await (await contract.award(id, recipient)).wait();
  toast("Nagrada je isplaćena.");
  await load();
}

async function refundBounty(id) {
  await requireWallet();
  toast("Potvrdi povrat u novčaniku...");
  await (await contract.refund(id)).wait();
  toast("Nagrada je vraćena.");
  await load();
}

function handle(action) {
  return async (event) => {
    try { await action(event); }
    catch (error) { console.error(error); toast(error.shortMessage || error.message || "Dogodila se greška."); }
  };
}

$("#connectButton").addEventListener("click", handle(connect));
$("#deployButton").addEventListener("click", handle(deployPlatform));
$("#bountyForm").addEventListener("submit", handle(createBounty));
$("#reportForm").addEventListener("submit", handle(submitReport));
$("#commentForm").addEventListener("submit", handle(submitComment));
window.ethereum?.on("accountsChanged", () => { signer = null; account = null; connect().catch(() => load()); });
window.ethereum?.on("chainChanged", () => location.reload());
load().catch((error) => toast(error.message));
