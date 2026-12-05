<?php
declare(strict_types=1);

/**
 * Datensparsame Besucherstatistik ohne Cookies und ohne Dienste Dritter.
 * Gespeichert werden nur Zähler je Tag (Seitenaufrufe, Besucher, Geräteart, Herkunft, angeklickte Links).
 * Zum Erkennen wiederholter Aufrufe am selben Tag wird aus IP-Adresse und Browserkennung mit einem
 * täglich neuen Zufallsschlüssel ein Kürzel gebildet; IP-Adressen selbst werden nie gespeichert.
 */

/** Typische Kennungen von Suchmaschinen, Vorschau-Diensten und Skripten – diese werden nicht gezählt. */
function rcb_stats_is_bot(string $ua): bool
{
    return $ua === '' || (bool)preg_match('/bot|crawl|spider|slurp|facebookexternalhit|preview|monitor|uptime|curl|wget|python|java\/|go-http|headless|lighthouse|pingdom|scan|fetch|http-client|okhttp|axios|php/i', $ua);
}

function rcb_stats_device(string $ua): string
{
    if (preg_match('/iPad|Tablet|Android(?!.*Mobile)/i', $ua)) { return 'Tablet'; }
    if (preg_match('/Mobile|iPhone|Android|Windows Phone/i', $ua)) { return 'Handy'; }
    return 'Computer';
}

/** Zähler um 1 erhöhen (legt den Eintrag bei Bedarf an). */
function rcb_stats_bump(PDO $db, string $day, string $kind, string $item, string $label = ''): void
{
    $item = mb_substr($item, 0, 500);
    $label = mb_substr($label, 0, 190);
    $key = sha1($day . '|' . $kind . '|' . $item);
    if (Database::isMysql()) {
        $db->prepare('INSERT INTO stats_hits (stat_key, day, kind, item, label, hits) VALUES (?,?,?,?,?,1) ON DUPLICATE KEY UPDATE hits = hits + 1' . ($label !== '' ? ', label = VALUES(label)' : ''))->execute([$key, $day, $kind, $item, $label]);
    } else {
        $db->prepare('INSERT INTO stats_hits (stat_key, day, kind, item, label, hits) VALUES (?,?,?,?,?,1) ON CONFLICT(stat_key) DO UPDATE SET hits = hits + 1' . ($label !== '' ? ', label = excluded.label' : ''))->execute([$key, $day, $kind, $item, $label]);
    }
}

/** Täglich wechselnder Zufallsschlüssel für die Besucher-Kürzel. */
function rcb_stats_salt(PDO $db, string $day): string
{
    $stmt = $db->prepare('SELECT setting_value FROM settings WHERE setting_key = ? LIMIT 1');
    $stmt->execute(['stats_salt']);
    $value = (string)($stmt->fetchColumn() ?: '');
    if (str_starts_with($value, $day . '|')) {
        return substr($value, 11);
    }
    $salt = bin2hex(random_bytes(16));
    $value = $day . '|' . $salt;
    $db->prepare(Database::isMysql()
        ? 'INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)'
        : 'INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value')->execute(['stats_salt', $value]);
    // Kürzel von vorgestern und älter löschen.
    $db->prepare('DELETE FROM stats_seen WHERE day < ?')->execute([date('Y-m-d', strtotime($day . ' -1 day'))]);
    return $salt;
}

/** Pfad der aufgerufenen Seite inkl. der Angaben, die eine eigene Seite bezeichnen (Reglement-Klasse, eigene Seite). */
function rcb_stats_path(?string $url = null): string
{
    $url = $url ?? (string)($_SERVER['REQUEST_URI'] ?? '/');
    $path = (string)parse_url($url, PHP_URL_PATH);
    if ($path === '' || $path === '/index.php') { $path = '/'; }
    parse_str((string)parse_url($url, PHP_URL_QUERY), $query);
    foreach (['klasse', 'slug'] as $param) {
        if (isset($query[$param]) && is_string($query[$param]) && preg_match('/^[a-z0-9._-]{1,80}$/i', $query[$param])) {
            $path .= '?' . $param . '=' . $query[$param];
            break;
        }
    }
    return $path;
}

/** Seitenaufruf zählen. Wird im Seitenkopf aufgerufen; Admins im Bearbeitungsmodus und Bots werden nicht gezählt. */
function rcb_stats_record_view(string $title): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET' || http_response_code() >= 400) { return; }
    // Wer im Admin angemeldet ist (Sitzungs-Cookie des Verwaltungsbereichs), wird nicht mitgezählt.
    if (!empty($_COOKIE['rcb_admin_session'])) { return; }
    $ua = (string)($_SERVER['HTTP_USER_AGENT'] ?? '');
    if (rcb_stats_is_bot($ua) || isset($_SERVER['HTTP_PURPOSE']) || ($_SERVER['HTTP_SEC_PURPOSE'] ?? '') === 'prefetch') { return; }
    $path = rcb_stats_path();
    $referer = (string)($_SERVER['HTTP_REFERER'] ?? '');
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    rcb_db_write(static function (PDO $db) use ($path, $title, $ua, $referer, $ip): void {
        $day = date('Y-m-d');
        rcb_stats_bump($db, $day, 'views', '');
        rcb_stats_bump($db, $day, 'page', $path, $title);
        rcb_stats_bump($db, $day, 'hour', date('H'));
        $hash = hash('sha256', rcb_stats_salt($db, $day) . '|' . $ip . '|' . $ua);
        $stmt = $db->prepare(Database::isMysql() ? 'INSERT IGNORE INTO stats_seen (seen_key, day) VALUES (?, ?)' : 'INSERT OR IGNORE INTO stats_seen (seen_key, day) VALUES (?, ?)');
        $stmt->execute([$hash, $day]);
        $host = strtolower((string)parse_url($referer, PHP_URL_HOST));
        $own = strtolower((string)preg_replace('/:\d+$/', '', (string)($_SERVER['HTTP_HOST'] ?? '')));
        $internal = $host !== '' && preg_replace('/^www\./', '', $host) === preg_replace('/^www\./', '', $own);
        if ($internal) {
            // Weg innerhalb der Webseite: von welcher Seite zu welcher Seite.
            $from = rcb_stats_path($referer);
            if ($from !== $path && !str_starts_with($from, '/admin')) { rcb_stats_bump($db, $day, 'flow', $from . ' → ' . $path); }
        }
        if ($stmt->rowCount() > 0) {
            // Erster Aufruf dieses Besuchers heute.
            rcb_stats_bump($db, $day, 'entry', $path);
            rcb_stats_bump($db, $day, 'vhour', date('H'));
            rcb_stats_bump($db, $day, 'visitors', '');
            rcb_stats_bump($db, $day, 'device', rcb_stats_device($ua));
            $host = preg_replace('/^(www\.|m\.|l\.|lm\.)/', '', $host) ?? $host;
            if ($host !== '' && !$internal) {
                rcb_stats_bump($db, $day, 'ref', $host);
            } else {
                rcb_stats_bump($db, $day, 'ref', '');
            }
        }
    });
}

/** Klick auf einen Link (externe Seite, Datei, E-Mail, Telefon) zählen – aufgerufen von /stat.php. */
function rcb_stats_record_click(string $url, string $label, string $page): void
{
    if (!empty($_COOKIE['rcb_admin_session'])) { return; }
    $url = trim($url);
    if ($url === '' || strlen($url) > 500) { return; }
    $ok = preg_match('#^https?://#i', $url) || preg_match('#^(mailto|tel):#i', $url) || str_starts_with($url, '/uploads/');
    if (!$ok) { return; }
    $label = trim(preg_replace('/\s+/', ' ', strip_tags($label)) ?? '');
    rcb_db_write(static function (PDO $db) use ($url, $label): void {
        rcb_stats_bump($db, date('Y-m-d'), 'click', $url, $label);
    });
}
