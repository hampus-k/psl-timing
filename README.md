# PSL-tidtagning

Tidtagning för parallellslalom enligt SSF:s alpina tävlingsregler § 618.
Webbapp på lokalt nätverk där tidtagardatorn är server, med en brygga mot FDS TBox.

## Paket

| Paket | Innehåll |
|---|---|
| `packages/core` | Stege, körordning, regler (§ 618), tidtagning av åk och ranking. Alla tider i µs. Inga beroenden. |
| `packages/fds` | Protokoll för FDS TBox: FDS-Binary (USB/serie), FDS-Timer (Tag Heuer-kompatibelt) och BLE. |
| `packages/server` | Händelselogg i SQLite (`node:sqlite`), tävlingsläge, HTTP och WebSocket. |
| `packages/bridge` | Brygga klocka → server: serieport/USB (DTR sätts), BLE, luckdetektering med nedladdning, simulerad klocka. |
| `packages/web` | Svelte-klient: tidtagning, startlista, speaker, stege och resultatlista. |

## Färdigt paket för Windows

```
npm run package:win
```

Ger `release/PSL-tid-<version>-win-x64.zip` med Node.js inbakat. Packa upp
var som helst (även på ett USB-minne) och dubbelklicka på `Starta PSL-tid.cmd`.
Ingen installation, inga administratörsrättigheter. Klocka och port väljs i
webbläsaren under Startlista → Klocka. En tagg `v*` som pushas till GitHub
bygger zip-filen och lägger den under Releases.

## Kom igång (utveckling)

Kräver Node.js 22.13 eller senare (för `node:sqlite`).

```
npm install
npm run build
npm test
```

Starta servern (den startar bryggan själv):

```
npm run server            # http://localhost:8080
```

Välj "Simulerad klocka" under Startlista → Klocka för att prova utan TBox.

Öppna http://localhost:8080/#/start och läs in `exempel/demotävling.csv` (16 åkare),
eller välj "Använd exempellista" (8 åkare). Tryck sedan "Skapa stegen".
Gå sedan till Tidtagning och tryck Tidtagning redo (F2).

## Bryggan från kommandoraden

Normalt startar servern bryggan. Den kan också köras fristående (då med `--no-bridge` till servern):

```
npm run bridge -- --list                                # visa serieportar
npm run bridge -- --protocol fds-binary --port COM3     # FDS-Binary via USB (rekommenderas)
npm run bridge -- --protocol fds-timer --port COM3      # Tag Heuer-läget
npm run bridge -- --protocol ble --name TBox            # Bluetooth, kräver @stoprocent/noble
```

Klockan måste stå i samma protokoll som bryggan. Kanaler för start och mål
ställs in under Startlista (standard: start 1, röd 2, blå 3).

## Nätverk

Servern skriver ut sina adresser när den startar. Datorn som kör servern är alltid
operatör. Andra datorer blir operatör bara med adressen som har `?token=…`,
annars får de läsa (speaker, resultat).

## Utveckling av webbklienten

```
npm run server      # i ett fönster
npm run dev:web     # vite på http://localhost:5173 med proxy till servern
```
