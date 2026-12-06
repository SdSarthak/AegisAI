"""Set a new password for an account, from the server's shell.

For servers without email set up, where users can't reset it themselves.
Run from backend/ with DATABASE_URL pointing at the database:

    python -m scripts.reset_password user@example.com
    python -m scripts.reset_password user@example.com --generate

The first asks for the new password; --generate prints a random strong one.
Either way every existing session of that user is signed out.
"""

import argparse
import getpass
import secrets
import string
import sys

from sqlalchemy import func

from app.core.database import SessionLocal
from app.core.security import get_password_hash, normalize_email, validate_password_strength
from app.models.user import User


def generate_password(length: int = 16) -> str:
    """Random password that always passes validate_password_strength."""
    alphabet = string.ascii_letters + string.digits + "!@#$%^&*"
    while True:
        password = "".join(secrets.choice(alphabet) for _ in range(length))
        try:
            return validate_password_strength(password)
        except ValueError:
            continue


def ask_password() -> str:
    while True:
        password = getpass.getpass("New password: ")
        try:
            validate_password_strength(password)
        except ValueError as exc:
            print(exc)
            continue
        if getpass.getpass("Type it again: ") != password:
            print("The passwords don't match.")
            continue
        return password


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Set a new password for an AegisAI account.")
    parser.add_argument("email", help="email address of the account")
    parser.add_argument(
        "--generate", action="store_true", help="generate a random strong password and print it"
    )
    args = parser.parse_args(argv)

    email = normalize_email(args.email)
    db = SessionLocal()
    try:
        user = db.query(User).filter(func.lower(User.email) == email).first()
        if user is None:
            print(f"No account found for {email}.", file=sys.stderr)
            return 1

        password = generate_password() if args.generate else ask_password()
        user.hashed_password = get_password_hash(password)
        # Signs out every session that used the old password.
        user.token_version = (user.token_version or 0) + 1
        db.commit()
    finally:
        db.close()

    print(f"Password updated for {email}. Existing sessions are signed out.")
    if args.generate:
        print(f"New password: {password}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
