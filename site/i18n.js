/**
 * English and German copy for the explainer page.
 *
 * German is written, not translated word for word. "Retry" and "Timeout" stay
 * English because that is what German engineers actually say; forcing
 * "Wiederholungsversuch" everywhere would read like a manual nobody uses.
 */

export const STRINGS = {
  en: {
    "meta.title": "integration-patterns · how it works",
    "nav.source": "Source",
    "nav.linkedin": "LinkedIn",
    "nav.lang": "Deutsch",
    "theme.toLight": "Switch to light theme",
    "theme.toDark": "Switch to dark theme",

    "hero.kicker": "TypeScript · zero dependencies",
    "hero.title": "Two systems, one wire,<br/>and everything that goes wrong on it.",
    "hero.lede":
      "Integrations fail in a narrow and very repetitive set of ways. A webhook arrives twice. An API times out after it already did the work. A service recovers, and every client that was waiting knocks it straight back over. This is a small library of the logic that handles those, written out properly.",
    "hero.cta": "Read the code",
    "hero.install": "Install",

    "problem.eyebrow": "The setting",
    "problem.title": "A timeout tells you nothing",
    "problem.body":
      "When a sender times out waiting for you, it does not learn whether you processed the message. It only learns that it stopped hearing from you. So it sends again. Every webhook sender worth using behaves this way, which means duplicates are not an edge case. They are the normal operating condition, and the only real question is whether the receiver was built for them.",
    "problem.caption": "The sender cannot tell these two situations apart.",
    "problem.lost": "Lost on the way out",
    "problem.lostBody": "Nothing happened. Resending is correct.",
    "problem.lostReply": "Lost on the way back",
    "problem.lostReplyBody": "It already happened. Resending books it twice.",

    "idem.eyebrow": "Pattern 01",
    "idem.title": "Idempotency",
    "idem.lede":
      "Run the effect at most once, however many times the message shows up. Press play and watch the same event arrive twice.",
    "idem.play": "Run the scenario",
    "idem.replay": "Run again",
    "idem.without": "Without protection",
    "idem.with": "With withIdempotency",
    "idem.step1": "First delivery arrives",
    "idem.step2": "Handler runs, shipment booked",
    "idem.step3": "Sender times out, delivers again",
    "idem.step4without": "Handler runs again. Booked twice.",
    "idem.step4with": "Key already done. Stored result returned, handler never runs.",
    "idem.gotchaTitle": "The mistake almost everyone makes",
    "idem.gotchaBody":
      "It is tempting to mark the key done the moment you start, so duplicates bounce off immediately. Do that and one transient failure becomes permanent silent data loss: the work never happened, but every future delivery is treated as a duplicate and dropped. A failing handler has to release its claim.",

    "retry.eyebrow": "Pattern 02",
    "retry.title": "Retry, backoff, jitter",
    "retry.lede":
      "Retries either help or turn a brief outage into a long one. The difference is jitter. Watch eight clients retry after the same failure.",
    "retry.play": "Run the scenario",
    "retry.replay": "Run again",
    "retry.naive": "Fixed backoff",
    "retry.naiveBody": "Every client waited the same amount. They all return at once and knock the service over again.",
    "retry.jitter": "Full jitter",
    "retry.jitterBody": "Each client picks a random point in the window. The load spreads and the service actually recovers.",
    "retry.formula": "Full jitter, not noise around a fixed delay",
    "retry.formulaBody":
      "The delay is picked uniformly from the whole window, and the window grows exponentially. Adding a few percent of randomness to a fixed delay only shifts the herd. It does not spread it.",

    "atomic.eyebrow": "Pattern 03",
    "atomic.title": "The claim has to be atomic",
    "atomic.lede":
      "All of the above rests on one property: two workers must never both be told they won the same key. Here are two ways to write that, one of which is wrong.",
    "atomic.play": "Run the scenario",
    "atomic.replay": "Run again",
    "atomic.wrong": "SELECT, then INSERT",
    "atomic.wrongBody":
      "Between the read and the write there is a window. Both workers read \"not present\". Both insert. Both proceed.",
    "atomic.right": "INSERT … ON CONFLICT DO NOTHING",
    "atomic.rightBody":
      "The database decides. One insert returns a row, the other returns nothing. Exactly one worker proceeds.",
    "atomic.note":
      "Under normal load you may never see the race. Under a redelivery storm, which is precisely when idempotency is supposed to save you, you will.",

    "status.eyebrow": "Scope",
    "status.title": "Built one pattern at a time",
    "status.body":
      "Each pattern ships with the failure it prevents written down, and the way people get it wrong. The code is short. The reasoning is the point.",
    "status.done": "Done",
    "status.planned": "Planned",
    "status.p1": "Idempotency",
    "status.p2": "Retry, backoff, jitter",
    "status.p3": "Dead-letter queue",
    "status.p4": "Reconciliation between two systems",
    "status.p5": "Circuit breaker",
    "status.next":
      "Reconciliation is the one I most want to get right. Two systems that both believe they are correct, and a decision about what to do with the difference, is the problem that eats the most time in practice and the one generic tooling covers least well.",

    "foot.built": "Built by",
    "foot.deps": "Zero runtime dependencies",
  },

  de: {
    "meta.title": "integration-patterns · wie es funktioniert",
    "nav.source": "Quellcode",
    "nav.linkedin": "LinkedIn",
    "nav.lang": "English",
    "theme.toLight": "Zum hellen Design wechseln",
    "theme.toDark": "Zum dunklen Design wechseln",

    "hero.kicker": "TypeScript · keine Abhängigkeiten",
    "hero.title": "Zwei Systeme, eine Leitung,<br/>und alles, was darauf schiefgeht.",
    "hero.lede":
      "Integrationen scheitern auf erstaunlich wenige, dafür immer gleiche Arten. Ein Webhook kommt zweimal an. Eine API läuft in einen Timeout, nachdem sie die Arbeit längst erledigt hat. Ein Dienst erholt sich, und sämtliche wartenden Clients werfen ihn sofort wieder um. Diese Bibliothek enthält die Logik dagegen, sauber ausgeschrieben.",
    "hero.cta": "Zum Code",
    "hero.install": "Installation",

    "problem.eyebrow": "Ausgangslage",
    "problem.title": "Ein Timeout sagt gar nichts",
    "problem.body":
      "Läuft der Sender in einen Timeout, erfährt er nicht, ob die Nachricht verarbeitet wurde. Er erfährt nur, dass er nichts mehr hört. Also schickt er erneut. Jeder brauchbare Webhook-Sender verhält sich so. Duplikate sind damit kein Sonderfall, sondern der Normalbetrieb, und die einzige Frage ist, ob der Empfänger dafür gebaut wurde.",
    "problem.caption": "Für den Sender sehen beide Fälle identisch aus.",
    "problem.lost": "Hinweg verloren",
    "problem.lostBody": "Nichts ist passiert. Erneut senden ist richtig.",
    "problem.lostReply": "Rückweg verloren",
    "problem.lostReplyBody": "Es ist bereits passiert. Erneut senden bucht doppelt.",

    "idem.eyebrow": "Muster 01",
    "idem.title": "Idempotenz",
    "idem.lede":
      "Den Effekt höchstens einmal ausführen, egal wie oft die Nachricht auftaucht. Auf Play drücken und zusehen, wie dasselbe Event zweimal ankommt.",
    "idem.play": "Szenario starten",
    "idem.replay": "Nochmal",
    "idem.without": "Ohne Schutz",
    "idem.with": "Mit withIdempotency",
    "idem.step1": "Erste Zustellung kommt an",
    "idem.step2": "Handler läuft, Sendung gebucht",
    "idem.step3": "Timeout beim Sender, zweite Zustellung",
    "idem.step4without": "Handler läuft erneut. Doppelt gebucht.",
    "idem.step4with": "Key ist erledigt. Gespeichertes Ergebnis zurück, Handler läuft nie.",
    "idem.gotchaTitle": "Der Fehler, den fast alle machen",
    "idem.gotchaBody":
      "Verlockend ist, den Key sofort beim Start auf erledigt zu setzen, damit Duplikate direkt abprallen. Genau dann wird aus einem einzigen vorübergehenden Fehler stiller, dauerhafter Datenverlust: Die Arbeit ist nie passiert, aber jede weitere Zustellung gilt als Duplikat und wird verworfen. Ein fehlgeschlagener Handler muss seinen Anspruch wieder freigeben.",

    "retry.eyebrow": "Muster 02",
    "retry.title": "Retry, Backoff, Jitter",
    "retry.lede":
      "Retries helfen entweder, oder sie machen aus einer kurzen Störung eine lange. Den Unterschied macht Jitter. Acht Clients nach demselben Fehler:",
    "retry.play": "Szenario starten",
    "retry.replay": "Nochmal",
    "retry.naive": "Fester Backoff",
    "retry.naiveBody": "Alle haben gleich lang gewartet. Alle kommen gleichzeitig zurück und werfen den Dienst erneut um.",
    "retry.jitter": "Full Jitter",
    "retry.jitterBody": "Jeder Client wählt einen zufälligen Punkt im Fenster. Die Last verteilt sich, der Dienst erholt sich wirklich.",
    "retry.formula": "Full Jitter, kein Rauschen um einen festen Wert",
    "retry.formulaBody":
      "Die Wartezeit wird gleichverteilt aus dem gesamten Fenster gezogen, und das Fenster wächst exponentiell. Ein paar Prozent Zufall auf eine feste Wartezeit verschiebt die Herde nur. Verteilen tut es sie nicht.",

    "atomic.eyebrow": "Muster 03",
    "atomic.title": "Der Anspruch muss atomar sein",
    "atomic.lede":
      "Alles davor hängt an einer einzigen Eigenschaft: Nie dürfen zwei Worker gleichzeitig hören, sie hätten denselben Key bekommen. Zwei Schreibweisen dafür, eine davon falsch.",
    "atomic.play": "Szenario starten",
    "atomic.replay": "Nochmal",
    "atomic.wrong": "SELECT, dann INSERT",
    "atomic.wrongBody":
      "Zwischen Lesen und Schreiben liegt ein Fenster. Beide Worker lesen \"nicht vorhanden\". Beide schreiben. Beide machen weiter.",
    "atomic.right": "INSERT … ON CONFLICT DO NOTHING",
    "atomic.rightBody":
      "Die Datenbank entscheidet. Ein Insert liefert eine Zeile zurück, das andere nichts. Genau ein Worker macht weiter.",
    "atomic.note":
      "Im Normalbetrieb sieht man die Race Condition vielleicht nie. Beim Zustellungssturm, also genau dann, wenn Idempotenz retten soll, sieht man sie.",

    "status.eyebrow": "Umfang",
    "status.title": "Muster für Muster gebaut",
    "status.body":
      "Zu jedem Muster gehört der Fehlerfall, den es verhindert, und die typische falsche Umsetzung. Der Code ist kurz. Es geht um die Begründung.",
    "status.done": "Fertig",
    "status.planned": "Geplant",
    "status.p1": "Idempotenz",
    "status.p2": "Retry, Backoff, Jitter",
    "status.p3": "Dead-Letter-Queue",
    "status.p4": "Abgleich zwischen zwei Systemen",
    "status.p5": "Circuit Breaker",
    "status.next":
      "Am meisten reizt mich der Abgleich. Zwei Systeme, die beide überzeugt sind, recht zu haben, und dann die Entscheidung, was mit der Differenz passiert. Das frisst in der Praxis die meiste Zeit und wird von Standardwerkzeugen am schlechtesten abgedeckt.",

    "foot.built": "Gebaut von",
    "foot.deps": "Keine Laufzeit-Abhängigkeiten",
  },
};
