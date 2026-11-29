# Patchboard

Lokalni hackathon MVP za bug bounty natječaje. Nagrade se polažu i isplaćuju kroz `BountyBoard` ugovor. Uz svaki natječaj postoji javna rasprava. Prijave ranjivosti kriptiraju se u pregledniku i spremaju u lokalnu datoteku izvan blockchaina.

## Pokretanje

Potrebni su Node.js 22+ i MetaMask (ili kompatibilan novčanik).

1. Instaliraj pakete: `yarn install` (ili `npm install`).
2. Kompajliraj ugovor: `npx hardhat build`.
3. U prvom terminalu pokreni lokalni lanac: `npx hardhat node`.
4. U drugom terminalu pokreni web: `npm run dev`.
5. Otvori <http://localhost:4173>.
6. U novčanik dodaj mrežu `http://127.0.0.1:8545`, chain ID `31337`, simbol `ETH`, te uvezi jedan od testnih računa koje je ispisao Hardhat node. **Testne privatne ključeve nikad ne koristi na javnoj mreži.**
7. Spoji novčanik, postavi `BountyBoard`, pa objavi natječaj. Za testiranje prijave prebaci na drugi testni račun. Za čitanje prijave vrati se na organizatorov račun u istom pregledniku.

Opseg testiranja, nagrada, rok i status vidljivi su i prije spajanja novčanika. Popis kriptiranih prijava poslužitelj vraća tek nakon svježeg potpisa organizatora.
Gumb **Pogledaj detalje** otvara puni prikaz natječaja s opisom, opsegom, organizatorom, točnim rokom, stanjem nagrade, pravilima prijave i posljednjim javnim komentarima.
Organizator ne može poslati prijavu na vlastiti natječaj. Gumb **Odspoji** odjavljuje novčanik iz aplikacije bez osvježavanja stranice; dopuštenje u MetaMasku ostaje dok ga ondje ne ukloniš. Promjena računa ili odspajanje briše nedovršene unose u obrascima i zatvara privatne prijave prethodnog računa.
Organizator može gumbom **Zatvori prijave** zaustaviti nove prijave prije roka. Postojeće se još mogu isplatiti do roka, a neisplaćena nagrada vraća se tek nakon roka.
Zaustavljen natječaj ostaje vidljiv sa statusom **Zaustavljen**, kako bi se mogla pratiti isplata ili povrat. Već postavljeni ugovor ne dobiva nove funkcije: za ovu promjenu treba postaviti novu verziju ugovora.
Prijavitelj u odjeljku **Moje prijave** vidi je li prijava na čekanju, nagrađena ili nije nagrađena te iznos natječaja i isplaćeni iznos. Čitanje statusa traži potpis njegova novčanika. Kad organizator isplati prijavu kroz sučelje, server provjerava transakciju na lancu i sprema vezu između prijave i isplate. Za starije isplate bez te veze prikazuje se da je nagrađena adresa, bez tvrdnje koja je točno prijava odabrana. Ova promjena ne zahtijeva novi ugovor.

## Lokalni testovi

```shell
npx hardhat build
npx tsc --noEmit
npx hardhat test
```

`Counter` datoteke su iz početnog Hardhat predloška i nisu dio Patchboard aplikacije.

## Privatnost i ograničenja

- Detalji prijave kriptiraju se AES-GCM ključem. Taj ključ se omata javnim RSA-OAEP ključem organizatora. Privatni RSA ključ ostaje u `localStorage` organizatorova preglednika. Gubitak tog preglednika ili ključa znači da se stare prijave ne mogu pročitati.
- Lokalni poslužitelj čuva kriptirane prijave u `.local-data/app.json`. Ta datoteka je ignorirana u Gitu. Adresa prijavitelja i vrijeme prijave vidljivi su poslužitelju; detalji ranjivosti nisu.
- Ovo je **lokalni demo**, ne produkcijski servis. Poslužitelj nema korisničke sesije, ograničavanje zahtjeva, trajnu bazu, sigurnosnu kopiju ključeva ni reviziju sigurnosti. Ne unositi stvarne ranjivosti ili stvarna sredstva.
- Nakon ponovnog pokretanja Hardhat lanca ili promjene ugovora zaustavi web poslužitelj i pokreni `npm run reset:local`. Stari `.local-data/app.json` bit će arhiviran u istoj mapi. Ponovno pokreni web, osvježi stranicu i postavi novi ugovor. Novi natječaj zamjenjuje pripadajući `patchboard-key-*` ključ u `localStorage`.
- Prije Sepolije treba odvojiti konfiguraciju mreže, adresu ugovora i spremište te zamijeniti lokalne `local://` reference trajnim javnim metapodacima.
