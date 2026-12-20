<?php
declare(strict_types=1);

require __DIR__ . '/../config.php';
require __DIR__ . '/../vendor/autoload.php';

use Dentysta\Reminder\ReminderJob;
use Dentysta\Sms\SmsGateway;
use GuzzleHttp\Client;
use Monolog\Logger;

$logger = new Logger('dentysta');
$job = new ReminderJob($logger, new SmsGateway(new Client()));
$job->remindOne((string) $_GET['phone'], (string) $_GET['slot']);

$method = 'get' . ucfirst((string) $_GET['f']);
$logger->info($patient->$method()); // EXPECT-GAP
echo 'ok';
