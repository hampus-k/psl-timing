# AlpinTiming

Tidtagning för alpina tävlingar (SL, GS, SG, DH för ungdom, under uppbyggnad) och parallellslalom enligt SSF:s alpina tävlingsregler § 618.
Webbapp på lokalt nätverk där tidtagardatorn är server, med en brygga mot FDS TBox. Kan också köras i Azure (molnläge).

## Paket

| Paket | Innehåll |
|---|---|
| `packages/core` | Gemensamt för alla tävlingsformer: grundtyper, tävlingsform, tidsformat, startnummer och EMIT-skylt. Alla tider i µs. Inga beroenden. |
| `packages/psl` | Parallellslalom: stege, körordning, regler (§ 618), tidtagning av åk, MSR-ranking och tidsschema. |
| `packages/alpine` | Alpint (SL, GS, SG, DH): lottning, startordning åk 2, köer för start, i banan och mål, resultat per klass (U8 utan placering). |
| `packages/fds` | Protokoll för FDS TBox: FDS-Binary (USB/serie) och FDS-Timer (Tag Heuer-kompatibelt). |
| `packages/server` | Händelselogg i SQLite (`node:sqlite`), tävlingsläge, HTTP och WebSocket. |
| `packages/bridge` | Brygga klocka → server: serieport/USB (DTR sätts), luckdetektering med nedladdning, simulerad klocka. |
| `packages/web` | Svelte-klient: tidtagning, startlista, speaker, stege och resultatlista. |

## Färdigt paket för Windows

```
npm run package:win
```

Ger `release/AlpinTiming-<version>-win-x64.zip` med Node.js inbakat. Packa upp
var som helst (även på ett USB-minne) och dubbelklicka på `Starta AlpinTiming.cmd`.
Ingen installation, inga administratörsrättigheter. Klocka och port väljs i
webbläsaren under Klocka. En tagg `v*` som pushas till GitHub
bygger zip-filen och lägger den under Releases.

## Menyn (från 0.24.0)

Menyn följer tävlingens faser: **Förbered → Kör → Efter**, med en **Översikt** i varje fas
(checklista och knapp för nästa steg). Klocka, Skylt och Tävlingar ligger under kugghjulet.
Förbered har flikar i arbetsordning (0.25.0): alpint Tävling, Anmälda, Klasser, Startnummer och lottning;
PSL Tävling, Anmälda, Ranking och nummerlappar, Klassordning och stegar. Flikarna visar bock när de är klara.
Andra datorer (bara läsning) ser som förut Speaker, Resultat och Tidsschema.

## Alpin tävling (från 0.13.0)

Välj **Alpint** när tävlingen skapas under Tävlingar. Under **Förbered** läses
anmälningsfilen från SSF TA in (välj disciplin om filen har flera), klasserna
ordnas, startnumren lottas och åk 1 startas. Tidtagningen har tre köer:

- Startkö: en startimpuls (kanal 1) går till den översta.
- I banan: en målimpuls (kanal 4) går till den som varit längst i banan; en
  mellantid (kanal 2 och 3, 0 = används inte) till den äldsta som saknar den.
- Mål: klara åk. Det som inte passar hamnar bland oparade tider.

Appen sätter aldrig DNF själv. Klasser utan placering (U8 och yngre som
standard) får tider i tidtagningen men inga tider utåt. Prova med
`exempel/alpint-anmalningar-exempel.csv` (påhittade namn) och den simulerade
klockan "alpint" under Klocka, eller `npm run demo:alpine`.

## Kom igång (utveckling)

Kräver Node.js 24 (fungerar från 22.13, som har `node:sqlite`). Paketen byggs med Node 24.

```
npm install
npm run build
npm test
```

Starta servern (den startar bryggan själv):

```
npm run server            # http://localhost:8080
```

Välj "Ingen – manuell simulering" under Klocka för att prova utan TBox: tangenterna 1–4 i tidtagningen ger impulser på kanal 1–4. Alla tider från klockan loggas per dag i `data/klocklogg/` och kan laddas ner under Klocka.

Öppna http://localhost:8080/#/start och läs in `exempel/demotävling.csv` (16 åkare),
eller välj "Använd exempellista" (8 åkare). Tryck sedan "Skapa stegen".
Gå sedan till Tidtagning och tryck Tidtagning redo (F2).

## Bryggan från kommandoraden

Normalt startar servern bryggan. Den kan också köras fristående (då med `--no-bridge` till servern):

```
npm run bridge -- --list                                # visa serieportar
npm run bridge -- --protocol fds-binary --port COM3     # FDS-Binary via USB (rekommenderas)
npm run bridge -- --protocol fds-timer --port COM3      # Tag Heuer-läget
```

Klockan måste stå i samma protokoll som bryggan. Kanaler för start och mål
ställs in under Klocka (standard: ingen start, röd 1, blå 4).

## Nätverk

Servern skriver ut sina adresser när den startar. Bara datorn som kör servern är
operatör. Andra datorer ser bara Speaker, Resultat och Tidsschema (utan
planeringen), och servern nekar alla kommandon som ändrar något från dem.

## Molnläge (Azure) och tidtagarstation

Samma kodbas kan också köras som webbplats, t.ex. i Azure App Service, medan
tidtagardatorn bara kör klocka och skylt. Det lokala läget ovan är oförändrat.

```
npm run cloud      # servern i molnläge (PSL_ADMIN_PASSWORD, PSL_DATA, PSL_BACKUP_URL)
npm run station -- --url http://localhost:8080 --key ABCD-EFGH-JKLM-NPQR
npm run package:azure   # release/AlpinTiming-<version>-azure.zip
```

- Publik läsning (speaker, resultat, tidsschema) utan inloggning; allt som
  ändrar kräver ett konto. Admin skapas från `PSL_ADMIN_PASSWORD`.
- Tidtagarstationen ansluter utgående med tävlingens stationsnyckel,
  buffrar klocktider på disk och skickar dem när förbindelsen finns.
- Kopior av händelseloggen till Azure Blob efter varje heat (`PSL_BACKUP_URL`).

Steg för steg: [docs/azure.md](docs/azure.md).

## Utveckling av webbklienten

```
npm run server      # i ett fönster
npm run dev:web     # vite på http://localhost:5173 med proxy till servern
```
