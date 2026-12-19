<?php
namespace Gwarancje;

trait GW_Logs
{
    protected function note($message)
    {
        error_log('[GW] ' . $message); // EXPECT: contact -> log; contact -> log [mask]
    }
}
