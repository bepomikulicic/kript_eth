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
- Nakon ponovnog pokretanja Hardhat lanca izbriši `.local-data/app.json` i pripadajuće `patchboard-key-*` stavke iz `localStorage`, jer adresa prethodno postavljenog ugovora više neće vrijediti.
- Prije Sepolije treba odvojiti konfiguraciju mreže, adresu ugovora i spremište te zamijeniti lokalne `local://` reference trajnim javnim metapodacima.
