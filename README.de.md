# integration-patterns

[English](./README.md) · **Deutsch**

Referenzimplementierungen der wenigen Muster, die darüber entscheiden, ob eine Integration zwischen zwei Systemen den Kontakt mit der Realität übersteht. TypeScript, **keine Laufzeit-Abhängigkeiten**, vollständig getestet.

Kein Framework und kein HTTP-Client. Es ist die kleine, unbequeme Logik zwischen zwei Systemen, die nie dafür gebaut wurden, miteinander zu reden. Sauber ausgeschrieben, damit man sie lesen, ihr widersprechen und sie kopieren kann.

### [Schritt für Schritt erklärt](https://arsalanrc.github.io/integration-patterns/)

Ein animierter Durchgang durch jedes Muster: zusehen, wie ein doppelter Webhook abgefangen wird, wie acht Clients einen sich erholenden Dienst umwerfen und danach eben nicht mehr, und wie ein `SELECT`-dann-`INSERT`-Anspruch die Race Condition tatsächlich verliert. Englisch und Deutsch, hell und dunkel.

```bash
pnpm add github:ArsalanRC/integration-patterns
```

> Direkt aus dem Repository installiert: Das `prepare`-Skript kompiliert beim Installieren, du
> brauchst also keinen Build-Schritt. **pnpm statt npm** ist Absicht. npm führt `postinstall`-Skripte
> von Abhängigkeiten standardmäßig aus, und genau das ist in diesem Ökosystem der wichtigste
> Angriffsweg für Supply-Chain-Attacken. pnpm blockiert sie, solange sie nicht einzeln freigegeben
> sind. Gleiche Registry, sicherere Voreinstellung.

## Warum es das gibt

Integrationen scheitern auf erstaunlich wenige, dafür immer gleiche Arten. Ein Webhook wird zweimal zugestellt. Eine Carrier-API läuft in einen Timeout, *nachdem* sie das Label erzeugt hat. Ein System liegt neunzig Sekunden flach, alle Clients wiederholen im selben Moment, und es bleibt liegen. ERP und Lager sind sich über den Bestand uneinig, und eine Woche lang fällt es niemandem auf.

Nichts davon ist exotisch. Teuer wird es, weil jeder Fall in jedem Dienst neu und leicht anders gelöst wird, meist unter Zeitdruck und meist erst, nachdem er jemanden schon eine Sendung gekostet hat.

Zu jedem Muster hier steht **der Fehlerfall, den es verhindert**, und, mindestens genauso wichtig, **die typische falsche Umsetzung**. Der Code ist kurz. Es geht um die Begründung.

## Idempotenz

> Das Problem: Ein Sender läuft in einen Timeout. Er weiß nicht, ob du die Nachricht verarbeitet hast, also schickt er sie erneut. Bucht dein Handler eine Sendung oder belastet eine Karte, ist das zweimal ein echter Vorfall.

```ts
import { withIdempotency, MemoryIdempotencyStore } from "@arsalanrc/integration-patterns";

const store = new MemoryIdempotencyStore();

const result = await withIdempotency(store, event.id, async () => {
  return bookShipment(event.payload);   // läuft höchstens einmal pro event.id
});
```

- **Erste Zustellung** beansprucht den Key, führt den Handler aus, speichert das Ergebnis.
- **Erneute Zustellung** liefert das gespeicherte Ergebnis, ohne irgendetwas auszuführen.
- **Gleichzeitige Zustellung** wirft `DuplicateInFlightError`, damit du mit 409 antworten kannst.
- **Handler wirft** gibt den Anspruch frei, damit ein Retry wirklich ein Retry ist.

Der letzte Punkt ist der, an dem es kippt. Verlockend ist, den Key sofort beim Start auf erledigt zu setzen, damit Duplikate direkt abprallen. Genau dann wird aus einem einzigen vorübergehenden Fehler stiller, dauerhafter Datenverlust: Die Arbeit ist nie passiert, aber jede weitere Zustellung gilt als Duplikat und wird verworfen. Ein Fehlschlag muss den Anspruch freigeben.

Der spiegelbildliche Fehler ist, auf eine gleichzeitige Zustellung mit 200 zu antworten. Der laufende Versuch kann immer noch scheitern, und du hast dem Sender gerade Erfolg gemeldet. Er wird nie wieder senden.

### Warum der Store eine Schnittstelle ist

`claim` **muss atomar sein**. Können zwei Worker gleichzeitig hören, sie hätten denselben Key bekommen, ist das Muster Dekoration.

```sql
INSERT INTO idempotency_keys (key, state, claimed_at)
VALUES ($1, 'in_flight', now())
ON CONFLICT (key) DO NOTHING
RETURNING key;
```

Die Arbeit macht `ON CONFLICT DO NOTHING`. Die naheliegende Variante, erst `SELECT` und dann `INSERT`, hat zwischen den beiden Anweisungen ein Fenster, in dem beide Worker "nicht vorhanden" lesen und beide schreiben. Im Normalbetrieb sieht man das vielleicht nie. Beim Zustellungssturm, also genau dann, wenn Idempotenz retten soll, sieht man es.

Das vollständige DDL, inklusive Aufräumen verwaister Ansprüche und Aufbewahrungsfrist, steht in [`schema.sql`](./schema.sql).

`MemoryIdempotencyStore` ist für Tests und Einzelprozess-Entwicklung. Als Produktionsoption ist er nicht gedacht: Sobald zwei Instanzen laufen, schützen dich zwei getrennte `Map`s vor gar nichts.

## Retry mit Backoff und Jitter

> Das Problem: Retries helfen entweder, oder sie machen aus einer kurzen Störung eine lange. Welches von beidem, hängt an zwei Entscheidungen.

```ts
import { retry, isRetryableHttpError } from "@arsalanrc/integration-patterns";

const label = await retry((attempt) => carrier.createLabel(shipment), {
  attempts: 4,
  baseMs: 250,
  deadlineMs: 10_000,
  isRetryable: isRetryableHttpError,
  onRetry: ({ attempt, delayMs, error }) => log.warn({ attempt, delayMs, error }),
});
```

**Erste Entscheidung: wissen, was man nicht wiederholt.** Eine 500 verdient einen zweiten Versuch. Eine 422 scheitert jedes Mal identisch, verbraucht dabei dein Budget und verzögert, dass der Fehler bei einem Menschen ankommt, der ihn beheben könnte. `isRetryable` ist deshalb Pflichtparameter und nicht optional: Es gibt keinen sicheren Standardwert, und nur der Aufrufer weiß es.

**Zweite Entscheidung: Jitter, und zwar richtig.** Ohne ihn wiederholen alle Clients, die während derselben Störung gescheitert sind, im selben Moment und werfen den sich gerade erholenden Dienst sofort wieder um.

Hier kommt **Full Jitter** zum Einsatz: Die Wartezeit wird gleichverteilt aus `[0, Fenster)` gezogen, das Fenster wächst exponentiell und ist gedeckelt.

```
delay = random() * min(maxDelayMs, baseMs * 2^attempt)
```

Ein paar Prozent Rauschen auf eine feste Wartezeit ist nicht dasselbe und funktioniert nicht. Es verschiebt die Herde, statt sie zu verteilen. Die Testsuite prüft die Verteilung, nicht nur die Obergrenze.

Zwei kleinere Details, die in Produktion zählen:

- **Kein Schlafen nach dem letzten Versuch.** Eine abschließende Wartezeit verzögert den Fehlschlag des Aufrufers ohne jeden Nutzen.
- **Die Deadline wird gegen die Wartezeit geprüft, die gleich ansteht**, nicht nur gegen die bereits verbrauchte Zeit. Über die eigene Deadline hinwegzuschlafen und es erst danach zu merken, verschwendet genau das Budget, das die Deadline schützen soll.

## Dead-Letter-Queue

Retry deckt die Fehler ab, die von selbst vorbeigehen. Ein kaputtes Payload, ein Schema, das der Consumer nicht mehr kennt, ein Konto, das zwischen Senden und Zustellen gelöscht wurde: Beim vierten Versuch wird nichts davon besser. Solche Nachrichten endlos zu wiederholen ist der Weg, wie eine Queue vollläuft und wie der eine echte Vorfall unter einer Million Kopien desselben Fehlers verschwindet.

```ts
await withDeadLetter(
  () => retry(() => deliver(msg), { attempts: 5, isRetryable: isRetryableHttpError }),
  { store, payload: msg, key: msg.id, attempts: 5 },
);
```

Der ursprüngliche Fehler erreicht immer den Aufrufer. Dieser Wrapper entscheidet nichts darüber, ob ein Fehlschlag endgültig ist, denn das gehört zu dem, der weiß, was die Nachricht ist.

**Der Eintrag speichert das Warum, nicht nur das Was.** Wer diese Queue öffnet, will wissen, woran es lag, und ein Payload allein zwingt ihn, den Fehler erst nachzustellen. Fehlerklasse, Meldung, Stack, Anzahl der Versuche und beide Zeitstempel liegen dabei.

**Replay geht einzeln und nur auf Zuruf.** Nichts läuft auf einem Timer erneut.

```ts
await replayDeadLetter(store, id, async (entry) => deliver(entry.payload));
```

Die Queue nach einem Ausfall am Stück zu wiederholen, wiederholt den Ausfall: Die Einträge liegen ja gerade deshalb dort, weil etwas kaputt war, und ist es das noch, wird aus einem Vorfall ein Ansturm. Ursache lesen, Sache reparieren, Eintrag wiederholen. Ein fehlgeschlagener Replay lässt den Eintrag genau dort, wo er war, ein Versuch kostet also nichts.

**Ein Dead Letter, das nicht geschrieben werden kann, ist der schlimmste Fall dieser Bibliothek.** Wirft der Store, dann wurde die Nachricht weder zugestellt noch festgehalten, sie ist also nirgends. Das zu schlucken, oder den ursprünglichen Fehler dadurch ersetzen zu lassen, ist der Weg, auf dem eine Nachricht verschwindet, ohne dass es jemand merkt. Stattdessen kommt `DeadLetterWriteError`, mit dem Zustellfehler als `cause` und dem Store-Fehler als `writeCause`. Auf den zweiten gehört ein Alarm: Der erste ist ein Anwendungsproblem, das hier ist eine verlorene Nachricht.

## Entwurf

**Keine Laufzeit-Abhängigkeiten.** Dieser Code liegt im Pfad jeder Nachricht, die eine Integration verarbeitet. Er sollte keinen Baum transitiver Pakete in diesen Pfad ziehen.

**Speicherunabhängig.** Das Verhalten ist über Schnittstellen definiert, dieselbe Logik läuft also in Produktion über Postgres und im Test über eine `Map`. Ein Datenbanktreiber steckt nicht in diesem Paket.

**Alles injizierbar, was ein Test steuern muss.** Uhr, Sleep und Zufall sind Parameter. Deshalb läuft die Suite in Millisekunden statt echte Backoff-Fenster abzuwarten, und deshalb lässt sich Jitter für Prüfungen deterministisch machen.

**Fehler sind Klassen.** Ein Webhook-Handler muss "Duplikat, antworte mit 200" von "wirklich fehlgeschlagen, antworte mit 500, damit der Sender es erneut versucht" unterscheiden können. Über einen Textvergleich geht das nicht.

## Stand

Offen entwickelt, Muster für Muster, jedes mit ausgeschriebener Begründung.

| Muster | Stand |
|---|---|
| Idempotenz | Fertig |
| Retry, Backoff, Jitter | Fertig |
| Dead-Letter-Queue | Fertig |
| Abgleich, Drifterkennung zwischen zwei Systemen | Geplant |
| Circuit Breaker | Geplant |

Am meisten reizt mich der Abgleich. Zwei Systeme, die beide überzeugt sind, recht zu haben, und dann die Entscheidung, was mit der Differenz geschieht. Das frisst in der Praxis die meiste Zeit und wird von Standardwerkzeugen am schlechtesten abgedeckt.

## Entwicklung

```bash
pnpm install
pnpm test          # 41 Tests
pnpm run type-check
pnpm run build
```

### Backoff-Strategien

| Strategie | Wartezeit | Wann | 
|---|---|---|
| `full` (Vorgabe) | irgendwo in `[0, window)` | Fast immer. Verteilt die Clients über das ganze Fenster, und genau das verhindert, dass sie gemeinsam zurückkommen |
| `equal` | `window/2` plus irgendwo in `[0, window/2)` | Wenn ein Retry teuer ist und nie sofort zurückkommen darf. Hält eine Untergrenze und verteilt trotzdem ein halbes Fenster |
| `none` | genau `window` | Tests und Demos, wo reproduzierbares Timing zählt. Nie gegen einen geteilten Dienst: Wer zusammen gescheitert ist, kommt zusammen zurück |

`attempts` begrenzt, wie oft versucht wird. `deadlineMs` begrenzt, wie lange
insgesamt gewartet wird. Das sind zwei verschiedene Fragen, und ein wichtiger
Aufruf will meist beides: `attempts` stoppt eine schnell scheiternde
Abhängigkeit, die Deadline stoppt eine langsame, bevor niemand mehr wartet.

## Autor

Arsalan Khadim · [LinkedIn](https://www.linkedin.com/in/muhammad-arsalan-khadim-b87550259/) · [GitHub](https://github.com/ArsalanRC)

## Lizenz

MIT © Arsalan Khadim
