<?php
use GuzzleHttp\Client;

class ReturnsApi
{
    private Client $http;

    public function __construct(private string $url)
    {
        $this->http = new Client(['timeout' => 3]);
    }

    public function announce(Address $address, string $reference): void
    {
        $this->http->post($this->url, ['json' => ['ref' => $reference]]); // EXPECT-NONE
        $this->http->post($this->url, ['json' => $this->row($address)]); // EXPECT: location -> http; identity -> http
    }

    private function row(Address $a): array
    {
        $row = [];
        $row['miasto'] = $a->city;
        $row['ulica'] = $a->address1;
        $row['nazwisko'] = $a->lastname;
        return $row;
    }
}
