import type { TourStep } from "./Tour";
import type { TourId } from "./tours";

/** Erstes Element einer Liste (Bereiche bzw. Übungen), außerhalb des Bearbeiten-Modus. */
const FIRST_ITEM = ".content .list-item:not(.editing)";

/** Startseite (Bereiche): erscheint beim ersten Öffnen der App. */
const start: TourStep[] = [
  {
    title: "Willkommen!",
    text: (
      <p>
        Hier hältst du deine Sätze im Fitnessstudio fest: Wiederholungen, Gewicht und deine
        Fortschritte. Die kurze Tour zeigt dir, wo was ist. Du kannst sie jederzeit überspringen.
      </p>
    )
  },
  {
    target: FIRST_ITEM,
    skipIfMissing: true,
    title: "Deine Bereiche",
    text: (
      <p>
        Bereiche wie Brust oder Beine sortieren deine Übungen. Tippe auf einen Bereich, um seine
        Übungen zu sehen. Darunter steht, wann du ihn zuletzt trainiert hast.
      </p>
    )
  },
  {
    target: '[data-tour="seed"]',
    skipIfMissing: true,
    title: "Bereiche anlegen",
    text: (
      <p>
        Noch ist alles leer. Hiermit legst du die üblichen Bereiche an (Schultern, Rücken, Brust,
        Beine …). Du kannst sie später umbenennen oder löschen.
      </p>
    )
  },
  {
    target: '[data-tour="add"]',
    skipIfMissing: true,
    title: "Neuer Bereich",
    text: <p>Fehlt dir ein Bereich? Hier legst du einen eigenen an.</p>
  },
  {
    target: '[data-tour="edit"]',
    skipIfMissing: true,
    title: "Bearbeiten",
    text: (
      <p>
        Damit kannst du die Liste per Ziehen sortieren, Einträge umbenennen (✎) oder löschen (✕).
        Mit „Fertig“ kommst du zurück.
      </p>
    )
  },
  {
    target: '[data-tour="account"]',
    skipIfMissing: true,
    title: "Dein Konto",
    text: (
      <>
        <p>
          Der kleine Punkt zeigt, ob alles gespeichert ist: <b className="tour-ok">grün</b> heißt
          auf dem Server, <b className="tour-warn">gelb</b> heißt, es wartet noch auf Internet.
        </p>
        <p>
          Eintragen klappt auch ohne Netz. Im Konto findest du außerdem den Pausentimer und kannst
          dir dieses Tutorial erneut ansehen.
        </p>
      </>
    )
  },
  {
    title: "Viel Spaß beim Training!",
    text: (
      <p>
        Öffne einen Bereich und lege deine erste Übung an. Beim ersten Mal zeige ich dir dort kurz
        die wichtigsten Knöpfe.
      </p>
    )
  }
];

/** Übungsliste eines Bereichs: beim ersten Öffnen eines Bereichs. */
const area: TourStep[] = [
  {
    target: FIRST_ITEM,
    skipIfMissing: true,
    title: "Übungen",
    text: (
      <p>
        Die Übungen dieses Bereichs. Darunter siehst du, wann und was du zuletzt gemacht hast.
        Antippen öffnet die Übung.
      </p>
    )
  },
  {
    target: '[data-tour="add"]',
    skipIfMissing: true,
    title: "Neue Übung",
    text: <p>Hier legst du eine Übung an, zum Beispiel Bankdrücken oder Klimmzüge.</p>
  },
  {
    target: '[data-tour="back"]',
    skipIfMissing: true,
    title: "Zurück",
    text: (
      <p>
        Hier geht es zurück zu den Bereichen. Die Zurück-Geste deines Handys funktioniert genauso.
      </p>
    )
  }
];

/** Eine Übung: beim ersten Öffnen einer Übung. */
const exercise: TourStep[] = [
  {
    target: '[data-tour="kind"]',
    skipIfMissing: true,
    title: "Art des Satzes",
    text: (
      <p>
        Links: <b>Wdh.</b> für Wiederholungen oder <b>Zeit</b>, etwa für Planks. Rechts:{" "}
        <b>KG</b> für Körpergewicht oder <b>+ Gewicht</b> für Hantel, Maschine und Co.
      </p>
    )
  },
  {
    target: '[data-tour="values"]',
    skipIfMissing: true,
    title: "Werte eingeben",
    text: (
      <p>
        Mit − und + anpassen oder direkt eintippen. Ab dem zweiten Satz stehen hier schon die Werte
        vom letzten Mal.
      </p>
    )
  },
  {
    target: '[data-tour="more"]',
    skipIfMissing: true,
    title: "Mehr Angaben",
    text: (
      <p>
        Hier änderst du das Datum (zum Nachtragen), markierst einen persönlichen Rekord (PR) oder
        schreibst eine Notiz dazu.
      </p>
    )
  },
  {
    target: '[data-tour="save"]',
    skipIfMissing: true,
    title: "Satz speichern",
    text: <p>Ein Tipp pro Satz. Das klappt auch ohne Internet.</p>
  },
  {
    target: '[data-tour="today"]',
    skipIfMissing: true,
    title: "Heute und letztes Mal",
    text: (
      <p>
        Hier erscheinen deine Sätze von heute. Hast du die Übung schon einmal gemacht, steht
        darunter, was du letztes Mal geschafft hast. Antippen eines Satzes zum Ändern oder Löschen.
      </p>
    )
  },
  {
    target: '[data-tour="history"]',
    skipIfMissing: true,
    title: "Verlauf",
    text: <p>Weiter unten findest du alle früheren Einträge, nach Tagen sortiert.</p>
  },
  {
    target: '[data-tour="awake"]',
    skipIfMissing: true,
    title: "Bildschirm anlassen",
    text: <p>Damit geht der Bildschirm während des Trainings nicht aus.</p>
  }
];

export const TOUR_STEPS: Record<TourId, TourStep[]> = { start, area, exercise };
