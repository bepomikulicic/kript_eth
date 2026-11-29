const { ethers } = window;
const $ = (selector) => document.querySelector(selector);
const enc = new TextEncoder();
const dec = new TextDecoder();
let state = { contractAddress: null, bounties: [] };
let provider, signer, account, contract, artifact;
let configPromise, config;
let activeInboxBountyId = null;
let awardPending = false;
let myReportsAuth = null;
let myReportsRequestId = 0;
let shownReportStatuses = new Map();
let activeDetailBountyId = null;
let detailRequestId = 0;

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

async function getConfig() {
  configPromise ??= api("/api/config");
  config = await configPromise;
  return config;
}

function bountyKey(id) {
  return `patchboard-key-${config.chainId}-${state.contractAddress}-${id}`;
}

function updateFeePreview() {
  if (!config) return;
  const preview = $("#feePreview");
  try {
    const reward = ethers.parseEther($("#bountyForm [name='reward']").value);
    if (reward <= 0n) throw new Error();
    const fee = reward * BigInt(config.feeBps) / 10_000n;
    preview.textContent = `Provizija platforme (${config.feeBps / 100}%): ${ethers.formatEther(fee)} ETH · ukupno za uplatu: ${ethers.formatEther(reward + fee)} ETH. Istraživač prima punu nagradu.`;
  } catch { preview.textContent = `Provizija platforme: ${config.feeBps / 100}% povrh nagrade.`; }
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
  const appConfig = await getConfig();
  const nextProvider = new ethers.BrowserProvider(window.ethereum);
  await nextProvider.send("eth_requestAccounts", []);
  const network = await nextProvider.getNetwork();
  if (network.chainId !== BigInt(appConfig.chainId)) throw new Error(`Prebaci novčanik na ${appConfig.network === "sepolia" ? "Sepoliju" : "lokalni Hardhat"} (chain ID ${appConfig.chainId}).`);
  provider = nextProvider;
  signer = await provider.getSigner();
  account = await signer.getAddress();
  $("#connectButton").textContent = `${account.slice(0, 6)}…${account.slice(-4)}`;
  $("#disconnectButton").hidden = false;
  await load();
  $("#myReportsNav").hidden = false;
  $("#moje-prijave").hidden = false;
  try { await loadMyReports(); }
  catch (error) { console.error(error); toast("Za prikaz statusa prijava klikni Osvježi status."); }
  return signer;
}

function clearWallet() {
  myReportsRequestId++;
  myReportsAuth = null;
  shownReportStatuses = new Map();
  provider = signer = account = contract = null;
  $("#connectButton").textContent = "Spoji novčanik";
  $("#disconnectButton").hidden = true;
  for (const selector of ["#reportForm", "#bountyForm", "#commentForm"]) $(selector).reset();
  $("#inboxSection").hidden = true;
  $("#inbox").replaceChildren();
  activeInboxBountyId = null;
  $("#discussionSection").hidden = true;
  $("#comments").replaceChildren();
  $("#myReportsNav").hidden = true;
  $("#moje-prijave").hidden = true;
  $("#myReports").replaceChildren();
  clearTimeout(toast.timer);
  $("#toast").classList.remove("show");
  render();
}

function disconnect() {
  clearWallet();
  toast("Novčanik je odspojen u aplikaciji.");
}

async function requireWallet() {
  return signer || connect();
}

async function load() {
  const appConfig = await getConfig();
  state = await api("/api/state");
  contract = state.contractAddress && !state.staleContract && provider ? new ethers.Contract(state.contractAddress, (await getArtifact()).abi, signer) : null;
  $("#deployBox").hidden = Boolean(state.contractAddress);
  $("#staleChainNotice").hidden = !state.staleContract;
  $("#networkLabel").textContent = appConfig.network === "sepolia" ? "SEPOLIA TESTNET" : "LOKALNI WEB3 DEMO";
  $("#deployNetwork").textContent = appConfig.network === "sepolia" ? "Sepoliji" : "lokalnoj mreži";
  $("#reportsNetwork").textContent = appConfig.network === "sepolia" ? "Sepoliji" : "lokalnom lancu";
  $("#footerNetwork").textContent = appConfig.network === "sepolia" ? "Sepolia testnet" : "Lokalni hackathon MVP";
  $("#staleChainNotice").textContent = appConfig.network === "sepolia" ?
    "Spremljeni ugovor nije nova verzija ili ne postoji na Sepoliji. Provjeri RPC i podatke za Sepoliju." :
    "Spremljeni ugovor nije nova verzija ili ne postoji na lokalnom lancu. Zaustavi web, pokreni npm run reset:local, zatim ponovno pokreni web i postavi novi ugovor.";
  updateFeePreview();
  await render();
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function bountyDisplay(bounty) {
  const onchain = bounty.chain;
  const isOrganizer = account?.toLowerCase() === bounty.organizer.toLowerCase();
  const open = onchain?.status === 0 && onchain.deadline > Date.now() / 1000;
  const status = state.staleContract ? "● UGOVOR NIJE SPREMAN" : !onchain ? "● MREŽA NEDOSTUPNA"
    : onchain.status === 1 ? "● ISPLAĆEN" : onchain.status === 2 ? "● VRAĆEN"
    : onchain.status === 3 ? "● ZAUSTAVLJEN" : open ? "● OTVOREN" : "● ROK ISTEKAO";
  return { onchain, isOrganizer, open, status };
}

async function render() {
  const list = $("#bountyList");
  const select = $("#reportBounty");
  list.replaceChildren();
  select.replaceChildren(new Option("Odaberi tuđi natječaj", ""));
  $("#emptyBounties").hidden = state.bounties.length > 0;
  $("#bountyCount").textContent = `${state.bounties.length} natječaja`;
  for (const bounty of [...state.bounties].reverse()) {
    const { onchain, isOrganizer, open, status } = bountyDisplay(bounty);
    const card = element("article", "bounty-card");
    const top = element("div", "card-top");
    top.append(element("span", "card-status", status), element("span", "card-id", `#${bounty.id}`));
    card.append(top, element("h3", "", bounty.title), element("p", "", bounty.description));
    const scope = element("div", "bounty-scope");
    scope.append(element("strong", "", "Opseg testiranja"), element("p", "", bounty.scope));
    card.append(scope);
    const meta = element("div", "card-meta");
    const reward = element("div");
    reward.append(element("small", "", "NAGRADA"), element("strong", "", onchain ? `${ethers.formatEther(onchain.reward)} ETH` : "—"));
    const deadline = element("div");
    deadline.append(element("small", "", "ROK"), element("strong", "", onchain ? new Date(Number(onchain.deadline) * 1000).toLocaleDateString("hr-HR") : "—"));
    meta.append(reward, deadline);
    card.append(meta);
    const actions = element("div", "card-actions");
    const details = element("button", "", "Pogledaj detalje");
    details.onclick = handle(() => showProgramDetails(bounty.id));
    actions.append(details);
    const discussion = element("button", "refund", "Rasprava");
    discussion.onclick = handle(() => showDiscussion(bounty));
    actions.append(discussion);
    if (open && !isOrganizer) {
      const report = element("button", "", "Prijavi ranjivost");
      report.onclick = () => { select.value = String(bounty.id); $("#prijava").scrollIntoView({ behavior: "smooth" }); };
      actions.append(report);
    }
    if (isOrganizer && !state.staleContract) {
      const inbox = element("button", "", "Vidi prijave");
      inbox.onclick = handle(() => showReports(bounty));
      actions.append(inbox);
      if (open) {
        const stop = element("button", "refund", "Zatvori prijave");
        stop.onclick = handle(() => stopBounty(bounty.id));
        actions.append(stop);
      }
      if ((onchain?.status === 0 || onchain?.status === 3) && onchain.deadline < Date.now() / 1000) {
        const refund = element("button", "refund", "Vrati nagradu");
        refund.onclick = handle(() => refundBounty(bounty.id));
        actions.append(refund);
      }
    }
    card.append(actions);
    list.append(card);
    if (open && !isOrganizer) select.add(new Option(bounty.title, String(bounty.id)));
  }
  if (activeDetailBountyId !== null) await renderProgramDetail(activeDetailBountyId, false);
}

async function renderProgramDetail(id, scroll) {
  const bounty = state.bounties.find((item) => item.id === id);
  if (!bounty) { $("#programDetail").hidden = true; activeDetailBountyId = null; return; }
  const requestId = ++detailRequestId;
  const { onchain, isOrganizer, open, status } = bountyDisplay(bounty);
  const section = $("#programDetail");
  section.hidden = false;
  $("#detailStatus").textContent = status;
  $("#detailTitle").textContent = bounty.title;
  $("#detailSubtitle").textContent = `Objavio ${bounty.organizer.slice(0, 6)}…${bounty.organizer.slice(-4)} · privatne prijave`;
  $("#detailId").textContent = `#${bounty.id}`;
  $("#detailDescription").textContent = bounty.description;
  $("#detailScope").textContent = bounty.scope;
  $("#detailOrganizerName").textContent = "Organizator programa";
  $("#detailOrganizerAddress").textContent = bounty.organizer;
  $("#detailReward").textContent = onchain ? `${ethers.formatEther(onchain.reward)} ETH` : "—";
  $("#detailPlatformFee").textContent = onchain ?
    `${ethers.formatEther(BigInt(onchain.reward) * BigInt(config.feeBps) / 10_000n)} ETH (${onchain.status === 1 ? "isplaćena" : onchain.status === 2 ? "vraćena" : "u pologu"})` : "—";
  $("#detailDeadline").textContent = onchain ? new Date(onchain.deadline * 1000).toLocaleString("hr-HR") : "—";
  $("#detailCreated").textContent = bounty.createdAt ? new Date(bounty.createdAt).toLocaleDateString("hr-HR") : "—";
  $("#detailEscrow").textContent = !onchain ? "Nedostupno" : onchain.status === 1 ? "Isplaćena"
    : onchain.status === 2 ? "Vraćena" : "Položena u ugovor";
  const actions = $("#detailActions");
  actions.replaceChildren();
  if (open && !isOrganizer) {
    const report = element("button", "button button-primary", account ? "Prijavi ranjivost" : "Spoji novčanik za prijavu");
    report.onclick = handle(async () => {
      await requireWallet();
      if (account?.toLowerCase() === bounty.organizer.toLowerCase()) throw new Error("Ne možeš prijaviti vlastiti natječaj.");
      const current = state.bounties.find((item) => item.id === bounty.id);
      if (!current || !bountyDisplay(current).open) throw new Error("Natječaj više nije otvoren za prijave.");
      $("#reportBounty").value = String(bounty.id);
      $("#prijava").scrollIntoView({ behavior: "smooth" });
    });
    actions.append(report);
  }
  if (isOrganizer && onchain && !state.staleContract) {
    const inbox = element("button", "button button-outline", "Vidi privatne prijave");
    inbox.onclick = handle(() => showReports(bounty));
    actions.append(inbox);
    if (open) {
      const stop = element("button", "button button-outline", "Zatvori prijave");
      stop.onclick = handle(() => stopBounty(bounty.id));
      actions.append(stop);
    }
    if ((onchain.status === 0 || onchain.status === 3) && onchain.deadline < Date.now() / 1000) {
      const refund = element("button", "button button-outline", "Vrati nagradu");
      refund.onclick = handle(() => refundBounty(bounty.id));
      actions.append(refund);
    }
  }
  $("#detailActionHint").textContent = state.staleContract ? "Spremljeni ugovor nije nova verzija ili ne postoji na odabranoj mreži."
    : !onchain ? "Podaci o ugovoru trenutačno nisu dostupni."
    : open ? "Nagrada je osigurana u ugovoru do isplate ili isteka roka."
    : onchain.status === 3 && onchain.deadline > Date.now() / 1000 ? "Nove prijave su zatvorene; postojeće se još mogu isplatiti do roka."
    : onchain.status === 1 ? "Nagrada je već isplaćena."
    : onchain.status === 2 ? "Nagrada je vraćena organizatoru."
    : "Rok je istekao; organizator može vratiti neisplaćenu nagradu.";
  $("#detailDiscussionButton").onclick = handle(() => showDiscussion(bounty));
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  const commentsBox = $("#detailComments");
  $("#detailCommentCount").textContent = "";
  commentsBox.replaceChildren(element("p", "detail-empty", "Učitavam raspravu..."));
  try {
    const comments = await api(`/api/comments?bountyId=${id}`);
    if (activeDetailBountyId !== id || requestId !== detailRequestId) return;
    $("#detailCommentCount").textContent = `${comments.length} komentara`;
    commentsBox.replaceChildren();
    if (!comments.length) commentsBox.append(element("p", "detail-empty", "Još nema javnih pitanja za ovaj natječaj."));
    for (const comment of comments.slice(-3).reverse()) {
      const item = element("div", "detail-comment");
      item.append(element("small", "", `${comment.author.slice(0, 6)}…${comment.author.slice(-4)} · ${new Date(comment.createdAt).toLocaleString("hr-HR")}`),
        element("p", "", comment.text));
      commentsBox.append(item);
    }
  } catch {
    if (activeDetailBountyId === id && requestId === detailRequestId) {
      $("#detailCommentCount").textContent = "";
      commentsBox.replaceChildren(element("p", "detail-empty", "Rasprava trenutačno nije dostupna."));
    }
  }
}

async function showProgramDetails(id) {
  activeDetailBountyId = id;
  await renderProgramDetail(id, true);
}

async function loadMyReports(silent = false) {
  if (!account || !signer) return;
  const viewer = account;
  const wallet = signer;
  const requestId = ++myReportsRequestId;
  const list = $("#myReports");
  if (!silent) list.replaceChildren(element("p", "", "Učitavam status prijava..."));
  try {
    if (!myReportsAuth || myReportsAuth.reporter.toLowerCase() !== viewer.toLowerCase() ||
        Date.now() - myReportsAuth.timestamp > 240_000) {
      const request = { reporter: viewer, timestamp: Date.now() };
      const signature = await wallet.signMessage(JSON.stringify(request));
      if (requestId !== myReportsRequestId || account?.toLowerCase() !== viewer.toLowerCase()) return;
      myReportsAuth = { ...request, signature };
    }
    const reports = await post("/api/reports/mine", myReportsAuth);
    if (requestId !== myReportsRequestId || account?.toLowerCase() !== viewer.toLowerCase()) return;
    list.replaceChildren();
    if (!reports.length) list.append(element("p", "", "S ovog računa još nema prijava."));
    let newAward = false;
    for (const report of [...reports].reverse()) {
      const previous = shownReportStatuses.get(report.id);
      if (previous && previous !== "awarded" && report.status === "awarded") newAward = true;
      shownReportStatuses.set(report.id, report.status);
      const labels = { pending: "ČEKA ODLUKU", awarded: "NAGRAĐENA", account_rewarded: "ADRESA NAGRAĐENA",
        not_selected: "NIJE NAGRAĐENA", unknown: "STATUS NEDOSTUPAN" };
      const descriptions = { pending: "Organizator još nije dodijelio nagradu.",
        awarded: "Ova prijava je odabrana i isplaćena.",
        account_rewarded: "Tvoja adresa primila je nagradu. Za ovu isplatu nije zabilježena točna prijava.",
        not_selected: "Ova prijava nije dobila nagradu.", unknown: "Podaci s odabrane mreže trenutačno nisu dostupni." };
      const card = element("article", "my-report-card");
      card.append(element("span", `my-report-status ${report.status}`, labels[report.status] || "STATUS NEDOSTUPAN"),
        element("h3", "", report.bountyTitle),
        element("small", "", `Prijava ${report.id.slice(0, 8)} · ${new Date(report.createdAt).toLocaleString("hr-HR")}`),
        element("p", "", descriptions[report.status] || descriptions.unknown));
      if (report.reward) card.append(element("small", "", `Nagrada natječaja: ${ethers.formatEther(report.reward)} ETH`));
      if (report.awardedAmount) card.append(element("strong", "", `Isplaćeno: ${ethers.formatEther(report.awardedAmount)} ETH`));
      if (report.txHash) card.append(element("small", "", `Transakcija: ${report.txHash.slice(0, 12)}…`));
      list.append(card);
    }
    if (newAward) toast("Tvoja prijava je nagrađena! Pogledaj Moje prijave.");
  } catch (error) {
    if (!silent && requestId === myReportsRequestId) list.replaceChildren(element("p", "", "Status nije dostupan. Pokušaj osvježiti."));
    throw error;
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
  if (activeDetailBountyId === bountyId) await renderProgramDetail(bountyId, false);
  toast("Javni komentar je objavljen.");
}

async function deployPlatform() {
  await requireWallet();
  if (state.contractAddress) return;
  const appConfig = await getConfig();
  const { abi, bytecode } = await getArtifact();
  const factory = new ethers.ContractFactory(abi, bytecode, signer);
  toast("Potvrdi postavljanje ugovora u novčaniku...");
  const deployed = await factory.deploy(appConfig.feeRecipient);
  await deployed.waitForDeployment();
  await post("/api/platform", { address: await deployed.getAddress() });
  toast(`Ugovor je postavljen na ${appConfig.network === "sepolia" ? "Sepoliju" : "lokalnu mrežu"}.`);
  await load();
}

async function createBounty(event) {
  event.preventDefault();
  const form = event.currentTarget;
  await requireWallet();
  if (state.staleContract) throw new Error(config.network === "sepolia" ?
    "Spremljeni ugovor nije nova verzija ili ne postoji na Sepoliji. Provjeri Sepolia podatke." :
    "Spremljeni ugovor nije nova verzija ili ne postoji na lokalnom lancu. Arhiviraj lokalne podatke naredbom npm run reset:local.");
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
  const appConfig = await getConfig();
  const reward = ethers.parseEther(String(data.get("reward")));
  const fee = reward * BigInt(appConfig.feeBps) / 10_000n;
  toast("Potvrdi polaganje nagrade u novčaniku...");
  const tx = await contract.createBounty(`${appConfig.metadataPrefix}${id}`, deadline, reward, { value: reward + fee });
  const receipt = await tx.wait();
  const eventLog = receipt.logs.map((log) => { try { return contract.interface.parseLog(log); } catch { return null; } }).find((log) => log?.name === "BountyCreated");
  const createdId = Number(eventLog.args.id);
  localStorage.setItem(bountyKey(createdId), JSON.stringify(privateKey));
  const metadata = { id: createdId, organizer: account, title, description, scope, publicKey, txHash: receipt.hash };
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
  if (bounty.organizer.toLowerCase() === account.toLowerCase()) throw new Error("Ne možeš prijaviti vlastiti natječaj.");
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
  try { await loadMyReports(); } catch (error) { console.error(error); }
}

async function showReports(bounty) {
  await requireWallet();
  if (account.toLowerCase() !== bounty.organizer.toLowerCase()) throw new Error("Samo organizator može čitati prijave.");
  const stored = localStorage.getItem(bountyKey(bounty.id)) ||
    (config.network === "local" ? localStorage.getItem(`patchboard-key-${bounty.id}`) : null);
  if (!stored) throw new Error("Privatni ključ za ovaj natječaj nije u ovom pregledniku.");
  const key = await crypto.subtle.importKey("jwk", JSON.parse(stored), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
  const request = { bountyId: bounty.id, organizer: account, timestamp: Date.now() };
  const reports = await post("/api/reports/inbox", { ...request, signature: await signer.signMessage(JSON.stringify(request)) });
  const onchain = await contract.bounties(bounty.id);
  const status = Number(onchain.status);
  const canAward = (status === 0 || status === 3) && Number(onchain.deadline) >= Date.now() / 1000;
  const inbox = $("#inbox");
  inbox.replaceChildren();
  activeInboxBountyId = bounty.id;
  $("#inboxSection").hidden = false;
  if (status === 3 && canAward) {
    inbox.append(element("p", "inbox-notice", "Nove prijave su zatvorene. Postojeće još možeš isplatiti do roka."));
  }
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
        award.onclick = handle(() => awardBounty(bounty.id, encrypted.reporter, encrypted.id));
        card.append(award);
      }
      inbox.append(card);
    } catch {
      inbox.append(element("p", "", "Jednu prijavu nije moguće dešifrirati."));
    }
  }
  $("#inboxSection").scrollIntoView({ behavior: "smooth" });
}

function updateVisibleInbox(id, message, settled) {
  if ($("#inboxSection").hidden || activeInboxBountyId !== id) return;
  const inbox = $("#inbox");
  inbox.querySelectorAll(".inbox-notice").forEach((notice) => notice.remove());
  if (settled) inbox.querySelectorAll(".inbox-card button").forEach((button) => button.remove());
  inbox.prepend(element("p", "inbox-notice", message));
}

async function awardBounty(id, recipient, reportId) {
  if (awardPending) return;
  awardPending = true;
  const buttons = activeInboxBountyId === id ? [...$("#inbox").querySelectorAll(".inbox-card button")] : [];
  buttons.forEach((button) => { button.disabled = true; });
  try {
    await requireWallet();
    if (!ethers.isAddress(recipient)) throw new Error("Neispravna adresa prijavitelja.");
    const selection = { reportId, bountyId: id, organizer: account, recipient };
    const signature = await signer.signMessage(JSON.stringify(selection));
    toast("Potvrdi isplatu u novčaniku...");
    const receipt = await (await contract.award(id, recipient)).wait();
    let notificationSaved = true;
    try { await post("/api/awards", { ...selection, txHash: receipt.hash, signature }); }
    catch (error) { notificationSaved = false; console.error("Isplata je prošla, ali točna prijava nije spremljena.", error); }
    updateVisibleInbox(id, "Nagrada za ovaj natječaj je isplaćena.", true);
    toast(notificationSaved ? "Nagrada je isplaćena. Prijavitelj će vidjeti obavijest." :
      "Nagrada je isplaćena. Status je vidljiv s lanca, ali točna prijava nije spremljena.");
    await load();
  } catch (error) {
    buttons.forEach((button) => { button.disabled = false; });
    throw error;
  } finally {
    awardPending = false;
  }
}

async function refundBounty(id) {
  await requireWallet();
  toast("Potvrdi povrat u novčaniku...");
  await (await contract.refund(id)).wait();
  updateVisibleInbox(id, "Nagrada za ovaj natječaj je vraćena organizatoru.", true);
  toast("Nagrada je vraćena.");
  await load();
}

async function stopBounty(id) {
  await requireWallet();
  toast("Potvrdi zatvaranje prijava u novčaniku...");
  await (await contract.stop(id)).wait();
  updateVisibleInbox(id, "Nove prijave su zatvorene. Postojeće još možeš isplatiti do roka.", false);
  toast("Nove prijave su zatvorene. Nagrada ostaje u ugovoru do isplate ili isteka roka.");
  await load();
}

function handle(action) {
  return async (event) => {
    try { await action(event); }
    catch (error) { console.error(error); toast(error.shortMessage || error.message || "Dogodila se greška."); }
  };
}

$("#connectButton").addEventListener("click", handle(connect));
$("#disconnectButton").addEventListener("click", disconnect);
$("#detailBackButton").addEventListener("click", () => {
  activeDetailBountyId = null;
  detailRequestId++;
  $("#programDetail").hidden = true;
  $("#natjecaji").scrollIntoView({ behavior: "smooth" });
});
$("#deployButton").addEventListener("click", handle(deployPlatform));
$("#bountyForm").addEventListener("submit", handle(createBounty));
$("#bountyForm [name='reward']").addEventListener("input", updateFeePreview);
$("#reportForm").addEventListener("submit", handle(submitReport));
$("#commentForm").addEventListener("submit", handle(submitComment));
$("#myReportsRefreshButton").addEventListener("click", handle(() => loadMyReports()));
setInterval(() => {
  if (account && !document.hidden && myReportsAuth && Date.now() - myReportsAuth.timestamp < 240_000) {
    loadMyReports(true).catch((error) => console.error("Status prijava nije osvježen.", error));
  }
}, 20_000);
window.ethereum?.on("accountsChanged", (accounts) => {
  if (!signer) return;
  clearWallet();
  if (accounts.length) connect().catch((error) => toast(error.message));
});
window.ethereum?.on("chainChanged", () => location.reload());
load().catch((error) => toast(error.message));
