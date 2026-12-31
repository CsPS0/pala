/// The one CSV format every Dart-side export uses (TUI, app): a UTF-8 BOM so
/// Excel reads the accents, semicolons because Hungarian Excel splits on ';',
/// every value quoted with inner quotes doubled, and CRLF line ends.
/// A value starting with = + - @ gets a leading apostrophe, so a spreadsheet
/// shows it as text and never runs it as a formula.
/// The extension writes the same format (KretaApi.toCsv).
String toCsv(List<String> header, Iterable<List<Object?>> rows) {
  final formula = RegExp(r'^[=+\-@\t\r]');
  String field(Object? v) {
    final s = (v ?? '').toString();
    return '"${formula.hasMatch(s) ? "'" : ''}${s.replaceAll('"', '""')}"';
  }

  final buffer = StringBuffer('\uFEFF');
  buffer.write('${header.join(';')}\r\n');
  for (final row in rows) {
    buffer.write('${row.map(field).join(';')}\r\n');
  }
  return buffer.toString();
}

/// Local calendar date as YYYY-MM-DD (the UTC date can be a day off).
String csvDate(DateTime? d) {
  if (d == null) return '';
  final l = d.toLocal();
  return '${l.year.toString().padLeft(4, '0')}-${l.month.toString().padLeft(2, '0')}-${l.day.toString().padLeft(2, '0')}';
}
