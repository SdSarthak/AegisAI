def sanitize_csv_field(value: str) -> str:
    if value and (value[0] in ('\t', '\r') or value.lstrip()[:1] in ('=', '+', '-', '@')):
        return "'" + value
    return value
