<?php
declare(strict_types=1);

require __DIR__ . '/../config.php';
require __DIR__ . '/../vendor/autoload.php';

use Dentysta\Booking\BookingService;
use Dentysta\Sms\SmsGateway;
use GuzzleHttp\Client;
use Monolog\Handler\StreamHandler;
use Monolog\Logger;

$logger = new Logger('dentysta');
$logger->pushHandler(new StreamHandler(__DIR__ . '/../var/app.log'));
$service = new BookingService($logger, new SmsGateway(new Client()));

$result = $service->book($_POST);
header('Content-Type: application/json');
echo json_encode($result);
