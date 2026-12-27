import os

from flask import Flask

from .models import db


def create_app():
    app = Flask(__name__)
    app.config["SQLALCHEMY_DATABASE_URI"] = os.environ.get("DATABASE_URL", "sqlite:///sklep.db")
    app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
    db.init_app(app)

    from .crm import bp as crm_bp
    from .klienci import bp as klienci_bp
    from .zamowienia import bp as zamowienia_bp

    app.register_blueprint(crm_bp)
    app.register_blueprint(klienci_bp)
    app.register_blueprint(zamowienia_bp)
    app.logger.info("aplikacja uruchomiona, blueprintow: %d", len(app.blueprints))  # EXPECT-NONE
    return app
