# PSL-tid i Azure (molnläge)

Samma program som den lokala appen, men servern körs i Azure App Service och
tidtagardatorn kör bara klocka och skylt ("tidtagarstation"). Den lokala appen
(Windows-zip, `Starta PSL-tid.cmd`) fungerar precis som tidigare och behöver
ingen internetuppkoppling.

```
 Publik (mobiler, speaker)      Tidtagare (inloggade)
          │  https                     │  https
          ▼                            ▼
   ┌────────────────────────────────────────────┐
   │  psl.sundsvallsslalomklubb.se              │   Azure App Service (sslk-psl)
   │  PSL-tid i molnläge, händelselogg i SQLite │──► Azure Blob: kopia efter varje heat
   └────────────────────────────────────────────┘
          ▲  wss, utgående, stationsnyckel
          │
   Tidtagardatorn: "Starta tidtagarstation.cmd"
   TBox (USB) och EMIT-skylt (RS-485)
```

| Vem | Vad | Inloggning |
|---|---|---|
| Alla | Speaker, Resultat, Tidsschema | Nej |
| Tidtagare | Tidtagning, Startlista, Klocka och skylt, Tävlingar | Ja |
| Admin | Som tidtagare, och konton (Tävlingar → Konton) | Ja |
| Tidtagarstationen | Skickar klocktider, styr klocka och skylt | Tävlingens stationsnyckel |

## 1. Kontrollera planen

Bytesmarknaden kör i App Service-planen **ASP-Bytesmarknad**. En ny app i
samma plan kostar inget extra och påverkar inte bytesmarknaden (den delar bara
datorkraft, och PSL-tid använder mycket lite).

Öppna ASP-Bytesmarknad i portalen och titta på **Översikt**:

- **Operativsystem**: ASP-Bytesmarknad är **Windows** (kontrollerat
  2026-12-07). PSL-tid körs där via IIS och iisnode (`web.config` och
  `iisnode.cjs` följer med i paketet). En plan kan bara ha appar med samma
  operativsystem, så välj Windows när appen skapas.
- **Prisnivå**: minst **Basic (B1)** (ASP-Bytesmarknad är B1). Free och Shared saknar hanterat
  certifikat för egen domän och Always On, och Free tillåter bara ett fåtal
  WebSocket-anslutningar samtidigt.

## 2. Skapa appen

Portalen → **Skapa en resurs** → **Webbapp**:

| Fält | Värde |
|---|---|
| Resursgrupp | Bytesmarknad |
| Namn | `sslk-psl` (blir sslk-psl.azurewebsites.net) |
| Publicera | Kod |
| Körningsstack | Node 22 LTS (eller Node 24 LTS) |
| Operativsystem | Windows (samma som planen) |
| Region | Samma som planen |
| App Service-plan | ASP-Bytesmarknad |

Skapa. Öppna sedan appen och gör inställningarna nedan.

### Konfiguration → Allmänna inställningar

- **Web sockets**: På
- **Always on**: På (annars somnar appen och stationen tappar förbindelsen)
- **ARR-tillhörighet**: Av spelar ingen roll; kör **en** instans (skala inte ut)
- **Startkommando**: lämna tomt på Windows (`web.config` startar servern).
  Bara på Linux: `node --no-warnings server.mjs --cloud`
- **Plattform**: 64 bitar
- **SCM Basic Auth Publishing Credentials**: På (behövs för GitHub Actions nedan)

### Inställningar → Miljövariabler (appinställningar)

| Namn | Värde |
|---|---|
| `PSL_MODE` | `cloud` |
| `PSL_ADMIN_PASSWORD` | ett långt lösenord för kontot **admin** |
| `PSL_DATA` | `D:\home\data` (Windows) eller `/home/data` (Linux) |
| `PSL_BACKUP_URL` | SAS-adressen från steg 3 (valfri men rekommenderas) |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | `false` (paketet är färdigbyggt) |
| `WEBSITE_NODE_DEFAULT_VERSION` | `~22` (Windows; sätts oftast av portalen) |

Datamappen under `D:\home` (Linux: `/home`) ligger kvar vid omstart och ny version. Lösenordet i
`PSL_ADMIN_PASSWORD` gäller alltid för admin, så ett glömt lösenord återställs
genom att ändra inställningen och starta om appen.

## 3. Säkerhetskopior i Azure Blob (rekommenderas)

1. Skapa ett **lagringskonto** i resursgruppen Bytesmarknad (Standard, LRS räcker).
2. **Containrar** → ny container `psl-backup` (privat).
3. Containern → **Delade åtkomsttoken**: behörighet Läsa, Lägga till,
   Skapa, Skriva, Lista. Sätt slutdatum långt fram (t.ex. 2 år). Generera.
4. Kopiera **Blob SAS-URL** till appinställningen `PSL_BACKUP_URL`.

Efter varje heat (och när en tävling avslutas) laddas tävlingens logg upp som
`<tävling>/<tid>.db` och `<tävling>/senaste.db`, plus `tavlingar.json`. Startar
appen med tom datamapp hämtas tävlingarna tillbaka därifrån. En `.db`-fil kan
också läggas i den lokala appens `data\tavlingar` och öppnas där.

## 4. Publicera

### Med GitHub Actions (rekommenderas)

1. Appen i portalen → **Översikt** → **Ladda ned publiceringsprofil**.
2. GitHub → repot → Settings → Secrets and variables → Actions:
   - Secret `AZURE_WEBAPP_PUBLISH_PROFILE`: hela innehållet i filen.
   - Variable `AZURE_WEBAPP_NAME`: `sslk-psl`.
3. Actions → **Publicera i Azure** → **Run workflow** (välj gren master).

Arbetsflödet bygger, kör testerna och publicerar. Kör det före en tävling,
inte under (appen startar om).

### För hand

```
npm ci
npm run package:azure
```

Ger `release\PSL-tid-<version>-azure.zip`. Gå till
`https://sslk-psl.scm.azurewebsites.net/ZipDeployUI` och dra zip-filen dit,
eller med Azure CLI:

```
az webapp deploy -g Bytesmarknad -n sslk-psl --src-path release\PSL-tid-0.10.0-azure.zip --type zip
```

Kontrollera: `https://sslk-psl.azurewebsites.net/api/me` ska svara
`{"cloud":true,"user":null}`.

## 5. Egen adress: psl.sundsvallsslalomklubb.se

`www.sundsvallsslalomklubb.se` pekar på bytesmarknaden och ändras inte.
PSL-tid får en egen underdomän.

1. Appen → **Anpassade domäner** → **Lägg till anpassad domän**.
   Välj "Alla andra domäntjänster", certifikat "App Service-hanterat",
   domän `psl.sundsvallsslalomklubb.se`. Portalen visar två DNS-poster.
2. Hos den som har klubbens DNS (där domänen är registrerad), lägg till:
   - `CNAME  psl         sslk-psl.azurewebsites.net`
   - `TXT    asuid.psl   <verifierings-id från portalen>`
3. Tillbaka i portalen: **Validera** → **Lägg till**. Certifikatet skapas
   och förnyas automatiskt.

En länk från klubbens webbplats till `https://psl.sundsvallsslalomklubb.se/#/live`
ger publiken resultaten direkt.

## 6. Första gången

1. Gå till `https://psl.sundsvallsslalomklubb.se/#/logga-in` och logga in
   som `admin` med lösenordet från `PSL_ADMIN_PASSWORD`.
2. **Tävlingar** → **Konton**: skapa ett konto per tidtagare.
3. **Tävlingar**: skapa tävlingen och läs in startlistan som vanligt.
4. **Klocka och skylt**: där står tävlingens **stationsnyckel**.

## 7. Tävlingsdagen: tidtagardatorn

1. Packa upp Windows-zippen (samma som för lokalt läge) och anslut TBox och skylt.
2. Dubbelklicka **Starta tidtagarstation.cmd**. Ange adressen
   `https://psl.sundsvallsslalomklubb.se` och stationsnyckeln. Svaren sparas;
   nästa gång räcker Enter.
3. Logga in i webbläsaren. Under **Klocka och skylt** syns stationen som
   ansluten. Välj klocka, port, kanaler och skylt där, precis som lokalt.

Bra att veta:

- Stationen ansluter utgående (som en webbläsare). Inga portar behöver
  öppnas och den fungerar bakom mobilt bredband.
- Varje klocktid sparas först på tidtagardatorn (`data\station-utkorg.json`)
  och tas bort först när molnet bekräftat att tiden ligger på disk. Vid
  nätavbrott skickas tiderna när förbindelsen är tillbaka, även efter
  omstart. Tiderna kommer från TBoxens klocka och blir alltså inte fel.
- Stationen mäter skillnaden mellan sin klocka och serverns, så den rullande
  tiden blir rätt även om tidtagardatorns klocka går fel.
- Nyckeln hör till den öppna tävlingen. Öppnas en annan tävling kopplas
  stationen bort; starta om den med den tävlingens nyckel. **Ny nyckel**
  under Klocka och skylt gör den gamla ogiltig direkt.
- Utan internet: kör `Starta PSL-tid.cmd` i stället (lokalt läge) som förut.

## Felsökning

- **Loggar**: appen → Övervakning → Loggström. På Windows skriver iisnode
  också till `D:\home\site\wwwroot\iisnode\` (Avancerade verktyg/Kudu).
- **Sidan svarar inte efter publicering (Windows)**: kontrollera i Kudu
  (Avancerade verktyg → Debug console) att `node -v` är 22.13 eller senare;
  `node:sqlite` finns inte i äldre versioner.
- **Plan B**: fungerar det inte i Windows-planen kan appen läggas i en egen
  Linux-plan (B1, egen månadskostnad). Paketet och inställningarna är desamma,
  plus startkommandot ovan.
- **Stationen säger "Fel stationsnyckel"**: kontrollera att rätt tävling är
  öppen på webbplatsen och kopiera nyckeln igen.
- **"Ingen tävling är öppen på servern"**: öppna tävlingen under Tävlingar.
- **Inloggningen hänger kvar efter att kontot tagits bort**: nej, servern
  kontrollerar kontot vid varje ändring och gör den inloggade till läsare.
