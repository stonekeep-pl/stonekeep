<?php

class Wycena_Request
{
    private $email;
    private $phone;
    private $first;
    private $items;

    public function __construct(array $post)
    {
        $this->email = $post['email'];
        $this->phone = $post['phone'];
        $this->first = $post['first_name'];
        $this->items = isset($post['items']) ? $post['items'] : [];
    }

    public function to_payload()
    {
        return ['email' => $this->email, 'phone' => $this->phone, 'lines' => count($this->items)];
    }

    public function summary()
    {
        $lines = array_map(function ($row) {
            return $row['sku'] . ' x' . $row['qty'];
        }, $this->items);
        return implode(', ', $lines);
    }

    public function greeting()
    {
        return 'Dzien dobry ' . $this->first . ',';
    }
}
