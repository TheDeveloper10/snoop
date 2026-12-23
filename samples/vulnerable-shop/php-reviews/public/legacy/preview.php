<?php
// Old preview page. The e-mails that ask for a review still link to it.
$title = $_GET['title'] ?? 'Your review';
$body = $_GET['body'] ?? '';
?>
<!doctype html>
<html>
<head>
  <title>Review preview</title>
</head>
<body>
  <h1><?= $title ?></h1>
  <p><?= htmlspecialchars($body, ENT_QUOTES, 'UTF-8') ?></p>
</body>
</html>
