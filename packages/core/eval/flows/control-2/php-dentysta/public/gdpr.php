<?php
declare(strict_types=1);

require __DIR__ . '/../config.php';
require __DIR__ . '/../vendor/autoload.php';

use Dentysta\Gdpr\AccessRequest;
use Monolog\Logger;

$request = new AccessRequest(new Logger('gdpr'));
$id = $request->register((string) $_POST['email']);
echo json_encode(['request' => $id]);
