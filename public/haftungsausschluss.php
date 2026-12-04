<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/bootstrap.php';
rcb_header();
?>
<section class="rcb-section"><div class="rcb-wrap" style="max-width:860px">
<h1><?= rcb_text('haftungsausschluss.titel', 'Haftungsausschluss') ?></h1>
<?= rcb_rich('haftungsausschluss.inhalt', <<<'HTML'
<h2>Haftung für Inhalte</h2>
<p>Die Inhalte dieser Website wurden mit Sorgfalt erstellt. Für die Richtigkeit, Vollständigkeit und Aktualität der Inhalte, insbesondere von Terminen, Streckeninformationen und Reglements, übernehmen wir jedoch keine Gewähr. Maßgeblich sind die Angaben der Veranstaltungsleitung vor Ort.</p>
<h2>Haftung für Links</h2>
<p>Diese Website enthält Links zu externen Websites Dritter, auf deren Inhalte wir keinen Einfluss haben. Für diese fremden Inhalte ist stets der jeweilige Anbieter oder Betreiber verantwortlich. Zum Zeitpunkt der Verlinkung waren keine Rechtsverstöße erkennbar. Bei Bekanntwerden von Rechtsverletzungen entfernen wir derartige Links umgehend.</p>
<h2>Urheberrecht</h2>
<p>Die durch den Verein erstellten Inhalte und Fotos auf dieser Website unterliegen dem deutschen Urheberrecht. Eine Verwendung außerhalb dieser Website bedarf der vorherigen Zustimmung des Vereins.</p>
<h2>Nutzung der Strecken</h2>
<p>Das Betreten des Vereinsgeländes sowie das Befahren der Onroad- und Offroad-Strecke erfolgen ausdrücklich <strong>auf eigene Gefahr</strong>. Das gilt für Mitglieder, Gastfahrer und Zuschauer gleichermaßen. Den Anweisungen der Verantwortlichen vor Ort sowie der Platzordnung ist Folge zu leisten.</p>
<p><strong>Jeder haftet für sich selbst:</strong> Jede Fahrerin und jeder Fahrer haftet selbst für Schäden, die sie oder er bzw. das eigene Modell an Personen, an anderen Modellen, an der Strecke oder an fremdem Eigentum verursacht. Für Kinder und Jugendliche haften die Erziehungsberechtigten bzw. die Aufsichtspersonen. Wir empfehlen eine private Haftpflichtversicherung, die Schäden durch ferngesteuerte Modellfahrzeuge abdeckt.</p>
<p>Der Verein übernimmt keine Haftung für Schäden an Modellen, Fahrzeugen, Akkus, Ladegeräten und sonstiger Ausrüstung oder für deren Verlust, ebenso nicht für Unfälle oder Schäden, die durch andere Nutzer verursacht werden. Ausgenommen sind – weil gesetzlich nicht ausschließbar – Schäden aus der Verletzung von Leben, Körper oder Gesundheit sowie Schäden, die auf Vorsatz oder grober Fahrlässigkeit des Vereins oder seiner Verantwortlichen beruhen.</p>
HTML) ?>
</div></section>
<?php rcb_footer(); ?>
