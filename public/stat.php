<?php
declare(strict_types=1);
// Nimmt anonyme Link-Klicks entgegen (navigator.sendBeacon aus site.js). Antwortet immer leer.
require_once __DIR__ . '/inc/bootstrap.php';
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && !rcb_admin_viewer() && !rcb_stats_is_bot((string)($_SERVER['HTTP_USER_AGENT'] ?? ''))) {
    rcb_stats_record_click((string)($_POST['u'] ?? ''), (string)($_POST['l'] ?? ''), (string)($_POST['p'] ?? ''));
}
http_response_code(204);
