<?php
declare(strict_types=1);
/**
 * Elektronische Widerrufsfunktion (§ 356a BGB) für den Online-Aufnahmeantrag.
 * Ablauf in zwei Schritten: Angaben eintragen → prüfen und bestätigen. Danach Eingangsbestätigung
 * mit Datum und Uhrzeit auf der Seite und per E-Mail. Ein Grund wird nicht abgefragt.
 */
require_once __DIR__ . '/inc/bootstrap.php';
require_once __DIR__ . '/inc/membership.php';

$clubEmail = rcb_setting('contact_email', 'rcb.zwickau@gmail.com');
$siteName = rcb_setting('site_name', 'RC Bande Zwickau e.V.');
$step = 'form';
$errors = [];
$form = ['first_name' => '', 'last_name' => '', 'email' => '', 'antrag_datum' => ''];
$receipt = null;

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
    foreach (['first_name', 'last_name'] as $f) { $form[$f] = mb_substr(trim(preg_replace('/\s+/', ' ', (string)($_POST[$f] ?? '')) ?? ''), 0, 120); }
    $form['email'] = mb_substr(trim((string)($_POST['email'] ?? '')), 0, 190);
    $date = trim((string)($_POST['antrag_datum'] ?? ''));
    $form['antrag_datum'] = preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) ? $date : '';

    $isBot = (string)($_POST['website'] ?? '') !== '' || !rcb_form_token_ok((string)($_POST['token'] ?? ''), 'widerruf');
    if ($form['first_name'] === '' || $form['last_name'] === '') { $errors[] = 'Bitte Vorname und Name angeben – so wie im Antrag.'; }
    if (!filter_var($form['email'], FILTER_VALIDATE_EMAIL)) { $errors[] = 'Bitte eine gültige E-Mail-Adresse angeben – am besten die aus dem Antrag.'; }

    $ipHash = hash('sha256', (string)($_SERVER['REMOTE_ADDR'] ?? '') . 'rcb-widerruf');
    $recent = rcb_rows("SELECT COUNT(*) AS n FROM membership_requests WHERE ip_hash = ? AND interest = 'Widerruf' AND created_at >= ?", [$ipHash, date('Y-m-d H:i:s', time() - 3600)]);
    if ((int)($recent[0]['n'] ?? 0) >= 5) { $errors[] = 'Es wurden gerade schon mehrere Widerrufe gesendet. Bitte versuche es später noch einmal oder schreib uns eine E-Mail.'; }

    if (!$errors && (string)($_POST['step'] ?? '') === 'pruefen') {
        $step = 'confirm';
    } elseif (!$errors && (string)($_POST['step'] ?? '') === 'senden') {
        if ($isBot) {
            header('Location: /widerruf.php?gesendet=1', true, 303);
            exit;
        }
        $now = date('Y-m-d H:i:s');
        // Passenden Online-Antrag suchen (gleiche E-Mail-Adresse, jüngster zuerst).
        $match = rcb_rows("SELECT id, created_at FROM membership_requests WHERE LOWER(email) = LOWER(?) AND interest = 'Aufnahmeantrag' ORDER BY created_at DESC LIMIT 1", [$form['email']]);
        $ref = $match ? ['id' => (int)$match[0]['id'], 'created_at' => (string)$match[0]['created_at']] : null;
        $details = json_encode([
            'kind' => 'widerruf',
            'antrag_datum' => $form['antrag_datum'],
            'ref_id' => $ref['id'] ?? 0,
            'ref_created_at' => $ref['created_at'] ?? '',
        ], JSON_UNESCAPED_UNICODE);

        $lines = [
            'Eingangsbestätigung: Widerruf Ihres Online-Aufnahmeantrags',
            '',
            'Ihr Widerruf ist am ' . date('d.m.Y', strtotime($now)) . ' um ' . date('H:i', strtotime($now)) . ' Uhr bei der ' . $siteName . ' eingegangen.',
            '',
            'Ihre Angaben:',
            'Name: ' . $form['first_name'] . ' ' . $form['last_name'],
            'E-Mail: ' . $form['email'],
            'Datum des Antrags: ' . ($form['antrag_datum'] !== '' ? date('d.m.Y', strtotime($form['antrag_datum'])) : 'nicht angegeben'),
            '',
            'Inhalt: Hiermit widerrufe ich meinen über die Webseite gestellten Aufnahmeantrag bei der ' . rtrim($siteName, '.') . '.',
            '',
            'Bei Fragen erreichen Sie uns unter ' . $clubEmail . '.',
            '',
            $siteName,
        ];
        $host = preg_replace('/^www\./', '', (string)(parse_url(rcb_setting('site_url', ''), PHP_URL_HOST) ?: preg_replace('/[^a-z0-9.-]/', '', strtolower((string)($_SERVER['HTTP_HOST'] ?? 'localhost')))));
        $from = 'From: ' . mb_encode_mimeheader($siteName, 'UTF-8') . ' <noreply@' . $host . ">\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit";
        $mailUser = @mail($form['email'], mb_encode_mimeheader('Eingangsbestätigung Ihres Widerrufs – ' . $siteName, 'UTF-8'), implode("\n", $lines), $from . "\r\nReply-To: " . $clubEmail);
        $mailClub = false;
        if (filter_var($clubEmail, FILTER_VALIDATE_EMAIL)) {
            $clubLines = ['Widerruf eines Online-Aufnahmeantrags über die Webseite', '', 'Eingegangen: ' . date('d.m.Y H:i', strtotime($now)) . ' Uhr', 'Name: ' . $form['first_name'] . ' ' . $form['last_name'], 'E-Mail: ' . $form['email'], 'Datum des Antrags laut Angabe: ' . ($form['antrag_datum'] !== '' ? date('d.m.Y', strtotime($form['antrag_datum'])) : '–'),
                'Zugeordneter Online-Antrag: ' . ($ref ? 'Nr. ' . $ref['id'] . ' vom ' . date('d.m.Y', strtotime($ref['created_at'])) : 'keiner gefunden (bitte von Hand prüfen)'), '', 'Der Absender hat eine Eingangsbestätigung per E-Mail erhalten.'];
            $mailClub = @mail($clubEmail, mb_encode_mimeheader('Widerruf Aufnahmeantrag: ' . $form['first_name'] . ' ' . $form['last_name'], 'UTF-8'), implode("\n", $clubLines), $from . "\r\nReply-To: " . $form['email']);
        }
        $saved = rcb_db_write(static function (PDO $db) use ($form, $details, $ipHash, $now, $mailClub): void {
            $db->prepare('INSERT INTO membership_requests (first_name, last_name, birth_date, email, phone, address, interest, vehicle, message, details, status, mail_sent, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute([$form['first_name'], $form['last_name'], '', $form['email'], '', '', 'Widerruf', '', '', $details, 'neu', $mailClub ? 1 : 0, $ipHash, $now]);
        });
        if ($saved || $mailClub) {
            header('Location: /widerruf.php?gesendet=' . rawurlencode(date('YmdHi', strtotime($now))) . '&mail=' . ($mailUser ? '1' : '0'), true, 303);
            exit;
        }
        $errors[] = 'Der Widerruf konnte gerade nicht gespeichert werden. Bitte schick ihn uns per E-Mail an ' . $clubEmail . '.';
    }
}

$sent = (string)($_GET['gesendet'] ?? '');
if ($sent !== '' && preg_match('/^\d{12}$/', $sent)) {
    $receipt = DateTime::createFromFormat('YmdHi', $sent);
}

rcb_header('join');
?>
<section class="rcb-section"><div class="rcb-wrap" style="max-width:760px">
<h1>Aufnahmeantrag widerrufen</h1>
<?php if ($sent !== ''): ?>
<div class="rcb-card"><div class="rcb-card-body rcb-form-success" role="status">
<h2>Dein Widerruf ist eingegangen</h2>
<?php if ($receipt): ?><p><strong>Eingangsbestätigung:</strong> Wir haben deinen Widerruf am <?= rcb_h($receipt->format('d.m.Y')) ?> um <?= rcb_h($receipt->format('H:i')) ?> Uhr erhalten.</p><?php endif; ?>
<p><?= ($_GET['mail'] ?? '') === '1' ? 'Eine Bestätigung mit Datum und Uhrzeit haben wir dir zusätzlich per E-Mail geschickt.' : 'Bitte bewahre diese Seite (z. B. als Screenshot) als Nachweis auf.' ?></p>
<p>Du musst nichts weiter tun. Bei Fragen: <a href="mailto:<?= rcb_h($clubEmail) ?>"><?= rcb_h($clubEmail) ?></a></p>
</div></div>
<?php elseif ($step === 'confirm'): ?>
<div class="rcb-card"><div class="rcb-card-body">
<h2>Schritt 2 von 2: Bitte prüfen und bestätigen</h2>
<p>Hiermit widerrufe ich meinen über die Webseite gestellten Aufnahmeantrag bei der <?= rcb_h(rtrim($siteName, '.')) ?>.</p>
<dl class="rcb-confirm-list"><dt>Name</dt><dd><?= rcb_h($form['first_name'] . ' ' . $form['last_name']) ?></dd><dt>E-Mail</dt><dd><?= rcb_h($form['email']) ?></dd><dt>Datum des Antrags</dt><dd><?= $form['antrag_datum'] !== '' ? rcb_h(date('d.m.Y', strtotime($form['antrag_datum']))) : 'nicht angegeben' ?></dd></dl>
<form method="post" action="/widerruf.php" class="rcb-form">
<input type="hidden" name="step" value="senden"><input type="hidden" name="token" value="<?= rcb_h((string)($_POST['token'] ?? rcb_form_token('widerruf'))) ?>">
<?php foreach ($form as $k => $v): ?><input type="hidden" name="<?= rcb_h($k) ?>" value="<?= rcb_h($v) ?>"><?php endforeach; ?>
<div class="rcb-hp" aria-hidden="true"><label for="website">Webseite</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div>
<p><button class="rcb-btn" type="submit">Widerruf jetzt bestätigen</button></p>
</form>
<form method="post" action="/widerruf.php" class="rcb-form"><input type="hidden" name="step" value="aendern"><?php foreach ($form as $k => $v): ?><input type="hidden" name="<?= rcb_h($k) ?>" value="<?= rcb_h($v) ?>"><?php endforeach; ?><input type="hidden" name="token" value="<?= rcb_h(rcb_form_token('widerruf')) ?>"><button type="submit" style="background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit">← Angaben ändern</button></form>
</div></div>
<?php else: ?>
<?= rcb_rich('widerruf.intro', '<p>Hier kannst du einen Aufnahmeantrag, den du über unsere Webseite gestellt hast, einfach online widerrufen. Einen Grund musst du nicht angeben. Nach dem Absenden bekommst du sofort eine Eingangsbestätigung mit Datum und Uhrzeit – auf dieser Seite und per E-Mail.</p>') ?>
<div class="rcb-card"><div class="rcb-card-body">
<h2>Schritt 1 von 2: Angaben zum Antrag</h2>
<?php if ($errors): ?><div class="rcb-form-errors" role="alert"><ul><?php foreach ($errors as $err): ?><li><?= rcb_h($err) ?></li><?php endforeach; ?></ul></div><?php endif; ?>
<form method="post" action="/widerruf.php" class="rcb-form" novalidate>
<input type="hidden" name="step" value="pruefen"><input type="hidden" name="token" value="<?= rcb_h(rcb_form_token('widerruf')) ?>">
<div class="rcb-hp" aria-hidden="true"><label for="website">Webseite</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div>
<div class="rcb-form-row"><div><label for="first_name">Vorname *</label><input id="first_name" name="first_name" required maxlength="120" autocomplete="given-name" value="<?= rcb_h($form['first_name']) ?>"></div>
<div><label for="last_name">Name *</label><input id="last_name" name="last_name" required maxlength="120" autocomplete="family-name" value="<?= rcb_h($form['last_name']) ?>"></div></div>
<label for="email">E-Mail-Adresse aus dem Antrag *</label><input id="email" name="email" type="email" required maxlength="190" autocomplete="email" value="<?= rcb_h($form['email']) ?>">
<label for="antrag_datum">Datum des Antrags <small>(falls bekannt)</small></label><input id="antrag_datum" name="antrag_datum" type="date" value="<?= rcb_h($form['antrag_datum']) ?>" style="max-width:220px">
<p class="rcb-form-note">* Pflichtfelder. Deine Angaben verwenden wir nur, um den Widerruf deinem Antrag zuzuordnen und dir den Eingang zu bestätigen.</p>
<p><button class="rcb-btn" type="submit">Weiter zur Bestätigung</button></p>
</form>
</div></div>
<?php endif; ?>
</div></section>
<?php rcb_footer(); ?>
