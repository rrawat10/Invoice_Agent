from sqlalchemy import text
from sqlalchemy.schema import CreateSchema

from alembic import context
from ledger.config import config, engine
from ledger.models import Base

schema = config().ledger_schema
if context.is_offline_mode():
    raise RuntimeError("Use a database connection to apply Ledger migrations.")

with engine().connect() as connection:
    connection.execution_options(schema_translate_map=None)
    connection.execute(text("SET search_path TO public"))
    connection.dialect.default_schema_name = "public"
    connection.execute(CreateSchema(schema, if_not_exists=True))
    connection.execute(text(f"REVOKE ALL ON SCHEMA {schema} FROM PUBLIC"))
    connection.commit()
    context.configure(
        connection=connection,
        target_metadata=Base.metadata,
        version_table_schema=schema,
        include_schemas=True,
        include_name=lambda name, kind, _parents: kind != "schema" or name == schema,
    )
    with context.begin_transaction():
        context.run_migrations()
