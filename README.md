# BountyBoard

**BountyBoard** je hackathon prototip platforme za bug bounty natječaje. Organizator položi nagradu u pametni ugovor, istraživač privatno prijavi ranjivost, a nakon potvrde prijave ugovor isplaćuje nagradu. Detalji ranjivosti ne objavljuju se na blockchainu.

🎥 **[Pogledaj Loom demo](https://www.loom.com/share/8186ee2db9594911a90c0fbfcd78f41c)**

💻 **[GitHub repozitorij](https://github.com/bepomikulicic/kript_eth)**

## Problem i ideja

Prijava ranjivosti treba ostati privatna dok organizator ne stigne provjeriti nalaz. Istraživač istovremeno želi vidjeti da je novac za nagradu stvarno osiguran. BountyBoard spaja privatne prijave s javno provjerljivom isplatom preko pametnog ugovora.

## Kako radi

1. **Organizator** objavi natječaj, odredi opseg, rok i nagradu te uplati nagradu i proviziju u ugovor.
2. **Istraživač** odabere natječaj i pošalje opis ranjivosti. Prijava se šifrira u pregledniku prije spremanja na poslužitelj.
3. **Organizator** pročita prijavu i odabere istraživača za isplatu. Ugovor šalje istraživaču punu nagradu, a platformi proviziju.
4. **Istraživač** u odjeljku „Moje prijave” vidi status i iznos ostvarene nagrade.

Provizija platforme iznosi **5 % nagrade** i plaća je organizator povrh iznosa za istraživača. Ako nagrada ne bude dodijeljena do isteka roka, organizator može povući uplaćenu nagradu i proviziju. Organizator može zaustaviti nove prijave i prije isteka roka.

## Dizajn i tehnički pristup

- Sučelje je podijeljeno na pregled natječaja, prijavu ranjivosti, praćenje vlastitih prijava i organizatorske radnje.
- Pametni ugovor čuva polog, rok i status; isplata se vidi u događaju transakcije. Sadržaj prijave ostaje izvan lanca.
- Preglednik šifrira prijavu s **AES-GCM**, a ključ prijave štiti organizatorovim javnim ključem **RSA-OAEP**. Poslužitelj sprema šifrirani sadržaj; privatni ključ za čitanje ostaje u organizatorovu pregledniku.
- Tehnologije: **Solidity**, **Hardhat 3**, **ethers.js**, **Node.js**, **HTML/CSS/JavaScript** i **MetaMask**.

Izvorni kod: [pametni ugovor](contracts/BountyBoard.sol), [web sučelje](web/) i [testovi](test/).

## AI alati

- **OpenAI Codex** korišten je kao pomoć pri razvoju aplikacije, pronalaženju i ispravljanju grešaka te pisanju dokumentacije. Funkcionalnosti su zatim ručno provjerene u aplikaciji, uključujući testiranje na Sepoliji.

## Pokretanje lokalno

Potrebni su Node.js 22+ i MetaMask.

```bash
npm install
npx hardhat build
```

U prvom terminalu pokreni lokalni blockchain:

```bash
npx hardhat node
```

U drugom terminalu pokreni aplikaciju:

```bash
npm run dev
```

Otvori **http://localhost:4173**, u MetaMasku odaberi lokalnu Hardhat mrežu (`chainId: 31337`) i poveži razvojni račun. U aplikaciji prvo postavi ugovor, a zatim možeš objaviti natječaj i poslati prijavu.

## Sepolia testnet

Aplikacija podržava i Sepoliju (`chainId: 11155111`). Za pokretanje u PowerShellu postavi Sepolia RPC URL i pokreni poslužitelj:

```powershell
$env:PATCHBOARD_NETWORK = "sepolia"
$env:PATCHBOARD_RPC_URL = "<tvoj Sepolia RPC URL>"
npm run dev
```

U MetaMasku odaberi **Sepolia** i poveži račun s testnim Sepolia ETH za mrežne naknade i polog. Ugovor se postavlja kroz aplikaciju potvrdom u MetaMasku. Primatelja provizije po potrebi možeš promijeniti varijablom `PATCHBOARD_FEE_RECIPIENT` prije pokretanja poslužitelja.

Ovo je lokalno pokretanje aplikacije na javnom testnom lancu. Za pristup s drugih računala potreban je javno dostupan poslužitelj i `PATCHBOARD_PUBLIC_URL` postavljen na njegovu adresu; podaci prijava i metapodaci inače su dostupni samo na lokalnom računalu.

## Testiranje i ograničenja

```bash
npx hardhat test
```

Prototip je testiran na lokalnom lancu i Sepoliji, uključujući objavu natječaja, privatnu prijavu i isplatu istraživaču uz proviziju platformi. Koristi **testni ETH**, ne pravi novac. Podaci poslužitelja spremaju se lokalno u `.local-data/`, a organizatorov privatni ključ za čitanje prijava ostaje u pohrani preglednika. Za javnu produkcijsku upotrebu trebali bi trajna pohrana, sigurnosna provjera i način sigurnog čuvanja ili obnove ključa.
