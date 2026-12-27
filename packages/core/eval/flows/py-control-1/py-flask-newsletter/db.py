import os

import psycopg2


def polacz():
    return psycopg2.connect(os.environ["DATABASE_URL"])
