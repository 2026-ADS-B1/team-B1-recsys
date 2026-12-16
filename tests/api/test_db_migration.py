"""US6.11: a database made before the card columns gets them added at startup."""
import sqlite3

from api.profile_store import ProfileStore


def test_old_users_table_gets_the_card_columns(tmp_path):
    path = tmp_path / "old.db"
    con = sqlite3.connect(path)
    con.execute(
        "CREATE TABLE users (id INTEGER PRIMARY KEY, username VARCHAR(64) UNIQUE NOT NULL, "
        "password_hash VARCHAR(255) NOT NULL DEFAULT '', display_name VARCHAR(64), tagline VARCHAR(255), "
        "card_style VARCHAR(32) NOT NULL DEFAULT 'walnut', avatar VARCHAR(32) NOT NULL DEFAULT 'clapperboard', "
        "movielens_user_id INTEGER, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
    )
    con.execute("INSERT INTO users (username) VALUES ('old_user')")
    con.commit()
    con.close()

    store = ProfileStore(path)
    account, _ = store.get_user_by_username("old_user")
    assert account.is_demo is False and account.member_no is None
    new = store.create_user("new_user")
    assert new.member_no == "0001"
