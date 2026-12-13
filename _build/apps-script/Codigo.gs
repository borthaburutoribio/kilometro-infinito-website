/**
 * Kilómetro Infinito: inscripciones y fotos de la web.
 * Se pega en una hoja de cálculo de Google (de Adrián o de Toribio) (Extensiones > Apps Script) y se publica como "App web".
 * Hace dos cosas:
 *  1. Recibe cada inscripción de la web: guarda el comprobante en Drive, agrega una fila a la planilla
 *     de esa carrera (la de Adrián o la que comparte con el organizador) y le avisa a Adrián por mail.
 *  2. Le pasa a la web la lista de fotos de cada carrera, sacada de una carpeta de Drive.
 *  3. Le escribe al corredor: un mail apenas se anota ("la recibimos") y otro cuando Adrián cambia
 *     el Estado de su fila de "Pendiente" a "Confirmado" (eso lo hace la función alEditar).
 *  4. Arma sola, por carrera, una pestaña con los confirmados ordenados por categoría.
 * Los pagos los sigue revisando Adrián a mano.
 * Después de pegar una versión nueva: correr UNA VEZ la función instalar (botón ▶ Ejecutar).
 */

const CARPETA_COMPROBANTES = 'KMI - Comprobantes';
const CARPETA_FOTOS = 'KMI - Fotos de carreras';
const MAX_MB = 9;
const COLUMNAS = ['Fecha', 'Estado', 'Apellido', 'Nombre', 'DNI', 'Nacimiento', 'Rama', 'Modalidad', 'Categoría', 'Monto', 'Celular', 'Mail', 'Ciudad', 'Equipo', 'Pareja o posta', 'Comprobante', 'Comentarios', 'Mail al corredor'];
const COL_ESTADO = 2, COL_AVISO = COLUMNAS.length;
const ESTADOS = ['Pendiente', 'Confirmado', 'Rechazado'];

function carpeta_(nombre, padre) {
  const it = padre ? padre.getFoldersByName(nombre) : DriveApp.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : (padre ? padre.createFolder(nombre) : DriveApp.createFolder(nombre));
}

const AVISAR_POR_MAIL = true;
// A quién le llegan los avisos. Vacío = a la cuenta de Google donde está instalado esto.
// Si lo instala Toribio en su cuenta, acá va el mail de Adrián (y la planilla se le comparte).
const MAILS_AVISO = 'granpremiopb@gmail.com';
// Clave que comparte con el bot de WhatsApp para mandar avisos de "consulta para responder".
const CLAVE_BOT = '';

// Los mails al corredor salen con este nombre, y si contesta, la respuesta le llega a Adrián.
const NOMBRE_REMITENTE = 'Kilómetro Infinito';

function destinatarios_() {
  return MAILS_AVISO || Session.getEffectiveUser().getEmail();
}

// El bot de WhatsApp no supo responder: le avisa a Adrián por mail con el link para escribirle.
function avisoBot_(d) {
  if (!CLAVE_BOT || d.clave !== CLAVE_BOT) return json_({ ok: false, error: 'Clave incorrecta' });
  const num = String(d.numero || '').replace(/\D/g, '');
  MailApp.sendEmail(destinatarios_(), `Consulta de WhatsApp para responder: +${num}`,
    `El bot de WhatsApp de KMI no pudo resolver esta consulta y le dijo a la persona que le vas a escribir vos.

${texto_(d.motivo, 1500)}

Escribile desde tu WhatsApp: https://wa.me/${num}`);
  return json_({ ok: true });
}

// Pestaña "Carreras" de esta planilla: columna A = nombre de la carrera tal cual sale en la web,
// columna B = link de la planilla de esa carrera (la que comparte con el organizador). Se crea sola.
function planillaDe_(carrera) {
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  let t = libro.getSheetByName('Carreras');
  if (!t) {
    t = libro.insertSheet('Carreras', 0);
    t.appendRow(['Carrera (tal cual sale en la web)', 'Link de la planilla de esa carrera (opcional)']);
    t.setFrozenRows(1); t.getRange(1, 1, 1, 2).setFontWeight('bold');
    return '';
  }
  const filas = t.getDataRange().getValues().slice(1);
  const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const f = filas.find(r => norm(r[0]) === norm(carrera) && /^https:\/\/docs\.google\.com\/spreadsheets\//.test(String(r[1]).trim()));
  return f ? String(f[1]).trim() : '';
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function texto_(v, max) {
  return String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max || 120);
}

// ---------------------------------------------------------------- Pestañas de cada carrera
function prepararHoja_(hoja) {
  if (hoja.getLastRow() === 0) {
    hoja.appendRow(COLUMNAS);
    hoja.setFrozenRows(1);
  }
  // Pestañas viejas: si les falta la columna "Mail al corredor", se agrega
  if (hoja.getRange(1, COL_AVISO).getValue() !== COLUMNAS[COL_AVISO - 1]) hoja.getRange(1, COL_AVISO).setValue(COLUMNAS[COL_AVISO - 1]);
  hoja.getRange(1, 1, 1, COLUMNAS.length).setFontWeight('bold');
  // La columna Estado es una listita: Pendiente / Confirmado / Rechazado
  const regla = SpreadsheetApp.newDataValidation().requireValueInList(ESTADOS, true).setAllowInvalid(true).build();
  hoja.getRange(2, COL_ESTADO, hoja.getMaxRows() - 1, 1).setDataValidation(regla);
}

// Pestaña "<carrera> · por categoría": los confirmados ordenados por rama, modalidad y categoría. Se arma sola con una fórmula.
function pestanaCategorias_(libro, hoja) {
  const nombre = (hoja.getName().slice(0, 80) + ' · por categoría');
  if (libro.getSheetByName(nombre)) return;
  const t = libro.insertSheet(nombre, hoja.getIndex());
  const ref = "'" + hoja.getName().replace(/'/g, "''") + "'";
  t.getRange('A1').setFormula(`=QUERY(${ref}!A:R, "select G, H, I, C, D, M, N where B = 'Confirmado' order by G, H, I, C label G 'Rama', H 'Modalidad', I 'Categoría', C 'Apellido', D 'Nombre', M 'Ciudad', N 'Equipo'", 1)`);
  t.setFrozenRows(1);
  t.getRange(1, 1, 1, 7).setFontWeight('bold');
}

// ---------------------------------------------------------------- Mails al corredor
function mailCorredor_(para, asunto, cuerpo) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(para)) return false;
  MailApp.sendEmail({ to: para, subject: asunto, body: cuerpo, name: NOMBRE_REMITENTE, replyTo: MAILS_AVISO || undefined });
  return true;
}

function mailRecibida_(f, carrera) {
  return mailCorredor_(f.mail, `Recibimos tu inscripción · ${carrera}`,
`Hola ${f.nombre},

Recibimos tu inscripción a ${carrera} y el comprobante de pago.
${f.categoria}${f.modalidad ? ' · ' + f.modalidad : ''}${f.monto ? ' · $ ' + Number(f.monto).toLocaleString('es-AR') : ''}

Revisamos el pago a mano y te escribimos de nuevo cuando quede confirmada.
Si tenés alguna duda, respondé este mail.

Kilómetro Infinito`);
}

function mailConfirmada_(f, carrera) {
  return mailCorredor_(f.mail, `Inscripción confirmada · ${carrera}`,
`Hola ${f.nombre},

Tu inscripción a ${carrera} está confirmada.
${f.categoria}${f.modalidad ? ' · ' + f.modalidad : ''}

Nos vemos en la largada.
Si tenés alguna duda, respondé este mail.

Kilómetro Infinito`);
}

function ahora_() {
  return Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'dd/MM HH:mm');
}

// Cuando Adrián cambia el Estado de una fila a "Confirmado", le llega el mail al corredor (una sola vez).
// La llama el disparador que crea instalar(). No se ejecuta a mano.
function alEditar(e) {
  const hoja = e.range.getSheet();
  if (hoja.getName() === 'Carreras' || / · por categoría$/.test(hoja.getName())) return;
  if (hoja.getRange(1, COL_ESTADO).getValue() !== 'Estado') return;
  const c0 = e.range.getColumn(), c1 = c0 + e.range.getNumColumns() - 1;
  if (COL_ESTADO < c0 || COL_ESTADO > c1) return;
  const r0 = Math.max(2, e.range.getRow()), r1 = e.range.getRow() + e.range.getNumRows() - 1;
  for (let r = r0; r <= r1; r++) {
    const v = hoja.getRange(r, 1, 1, COL_AVISO).getValues()[0];
    if (String(v[COL_ESTADO - 1]).trim() !== 'Confirmado') continue;
    if (/confirmación/i.test(String(v[COL_AVISO - 1]))) continue;
    const f = { nombre: v[3], categoria: v[8], modalidad: v[7], mail: String(v[11]).trim() };
    try {
      const ok = mailConfirmada_(f, hoja.getName());
      hoja.getRange(r, COL_AVISO).setValue(ok ? `Confirmación enviada ${ahora_()}` : 'Mail inválido: avisale por WhatsApp');
    } catch (err) {
      hoja.getRange(r, COL_AVISO).setValue('No salió el mail (¿límite diario?): reintentá mañana cambiando el Estado');
    }
  }
}

// Correr UNA VEZ después de pegar el código: crea el disparador de alEditar y prepara las pestañas que ya existen.
function instalar() {
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'alEditar').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('alEditar').forSpreadsheet(libro).onEdit().create();
  libro.getSheets().forEach(h => {
    if (h.getName() === 'Carreras' || / · por categoría$/.test(h.getName())) return;
    if (h.getRange(1, 1).getValue() !== 'Fecha') return;
    prepararHoja_(h);
    pestanaCategorias_(libro, h);
  });
}

// ---------------------------------------------------------------- 1. Inscripciones
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const d = JSON.parse(e.postData.contents);
    if (d.tipo === 'aviso_bot') return avisoBot_(d);
    const obligatorios = ['carrera', 'nombre', 'apellido', 'dni', 'nac', 'cel', 'mail', 'categoria'];
    for (const k of obligatorios) if (!texto_(d[k])) return json_({ ok: false, error: 'Falta ' + k });
    if (!d.comprobante || !d.comprobante.data) return json_({ ok: false, error: 'Falta el comprobante' });
    const bytes = Utilities.base64Decode(d.comprobante.data);
    if (bytes.length > MAX_MB * 1048576) return json_({ ok: false, error: 'El comprobante pesa demasiado' });
    const tipo = /^(image\/(jpeg|png|webp|heic)|application\/pdf)$/.test(d.comprobante.type) ? d.comprobante.type : 'application/octet-stream';

    // El comprobante va a una carpeta por carrera (privada: solo la ve Adrián)
    const dni = texto_(d.dni, 12).replace(/\D/g, '');
    const nombreArchivo = `${texto_(d.apellido, 40)} ${texto_(d.nombre, 40)} - DNI ${dni} - ${Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd HH.mm')}`;
    const dir = carpeta_(texto_(d.carrera, 80), carpeta_(CARPETA_COMPROBANTES));
    const archivo = dir.createFile(Utilities.newBlob(bytes, tipo, nombreArchivo));

    // ¿Dónde se anota? Si en la pestaña "Carreras" Adrián puso el link de la planilla de esa carrera
    // (la misma que comparte con el organizador), va ahí, a una pestaña "Inscriptos por la web".
    // Si no, va a esta planilla, a una pestaña con el nombre de la carrera.
    const carrera = texto_(d.carrera, 90);
    const destino = planillaDe_(carrera);
    const libro = destino ? SpreadsheetApp.openByUrl(destino) : SpreadsheetApp.getActiveSpreadsheet();
    const nombreHoja = destino ? 'Inscriptos por la web' : carrera;
    let hoja = libro.getSheetByName(nombreHoja);
    if (!hoja) {
      hoja = libro.insertSheet(nombreHoja);
      prepararHoja_(hoja);
      if (!destino) pestanaCategorias_(libro, hoja);
    } else if (hoja.getRange(1, COL_AVISO).getValue() !== COLUMNAS[COL_AVISO - 1]) prepararHoja_(hoja);
    const fila = [
      new Date(), 'Pendiente', texto_(d.apellido, 60), texto_(d.nombre, 60), "'" + dni, texto_(d.nac, 10), texto_(d.rama, 12),
      ({ comp: 'Competitiva', pro: 'PRO', grav: 'Gravel', promo: 'Promocional', prin: 'Principiantes', '5k': '5K', '10k': '10K' })[d.modalidad] || texto_(d.modalidad, 20), texto_(d.categoria, 40), Number(d.monto) || '', "'" + texto_(d.cel, 30), texto_(d.mail, 80),
      texto_(d.ciudad, 60), texto_(d.equipo, 60), texto_(d.pareja, 220), archivo.getUrl(), texto_(d.coment, 300), ''
    ];
    hoja.appendRow(fila);
    const filaN = hoja.getLastRow();

    // Mail al corredor: "recibimos tu inscripción"
    try {
      const ok = mailRecibida_({ nombre: fila[3], categoria: fila[8], modalidad: fila[7], monto: fila[9], mail: fila[11] }, carrera);
      hoja.getRange(filaN, COL_AVISO).setValue(ok ? `Recibida enviada ${ahora_()}` : 'Mail inválido');
    } catch (e3) { hoja.getRange(filaN, COL_AVISO).setValue('No salió el mail de recibida'); }

    // Aviso por mail a Adrián (a la cuenta de Google donde está instalado esto)
    if (AVISAR_POR_MAIL) {
      try {
        MailApp.sendEmail(destinatarios_(), `Nueva inscripción: ${fila[2]} ${fila[3]} · ${carrera}`,
          `${fila[2]} ${fila[3]} (DNI ${dni}) se inscribió desde la web en ${carrera}.\n${fila[8]} · $ ${fila[9]}\nCelular: ${fila[10]} · Mail: ${fila[11]}\n\nComprobante: ${fila[15]}\nPlanilla: ${libro.getUrl()}`);
      } catch (e2) { /* si se pasa del límite diario de mails, la inscripción igual queda guardada */ }
    }
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: 'No se pudo guardar' });
  } finally {
    lock.releaseLock();
  }
}

// Lista pública de una carrera: solo los confirmados, y solo nombre, categoría, ciudad y equipo (nunca DNI, mail, celular ni pago).
function inscriptos_(carrera) {
  const cache = CacheService.getScriptCache(), clave = 'ins:' + carrera, c = cache.get(clave);
  if (c) return json_(JSON.parse(c));
  const destino = planillaDe_(carrera);
  const libro = destino ? SpreadsheetApp.openByUrl(destino) : SpreadsheetApp.getActiveSpreadsheet();
  const hoja = libro.getSheetByName(destino ? 'Inscriptos por la web' : carrera);
  let out = [];
  if (hoja && hoja.getRange(1, COL_ESTADO).getValue() === 'Estado' && hoja.getLastRow() > 1) {
    out = hoja.getRange(2, 1, hoja.getLastRow() - 1, 15).getValues().filter(v => String(v[1]).trim() === 'Confirmado')
      .map(v => ({ apellido: String(v[2]), nombre: String(v[3]), modalidad: String(v[7]), categoria: String(v[8]), ciudad: String(v[12]), equipo: String(v[13]), pareja: String(v[14]).split(' · ')[0] }));
  }
  const r = { ok: true, inscriptos: out }, txt = JSON.stringify(r);
  if (txt.length < 90000) cache.put(clave, txt, 60);
  return json_(r);
}

// ---------------------------------------------------------------- 2. Fotos por carrera
// Adrián crea, dentro de "KMI - Fotos de carreras", una carpeta por carrera (ej.: "2026-11-22 Vuelta a Coronel Vidal")
// y la comparte como "Cualquier persona con el enlace puede ver". La web muestra las carpetas compartidas.
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.inscriptos) return inscriptos_(texto_(p.inscriptos, 90));
  if (p.fotos === 'lista') {
    const cache = CacheService.getScriptCache(), c = cache.get('lista');
    if (c) return json_(JSON.parse(c));
    const raiz = carpeta_(CARPETA_FOTOS), out = [];
    const it = raiz.getFolders();
    while (it.hasNext()) {
      const f = it.next();
      if (f.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK && f.getSharingAccess() !== DriveApp.Access.ANYONE) continue;
      const fs = f.getFiles(); let n = 0, tapa = '';
      while (fs.hasNext()) { const x = fs.next(); if (!/^image\//.test(x.getMimeType())) continue; if (!tapa) tapa = x.getId(); n++; }
      if (n) out.push({ id: f.getId(), nombre: f.getName(), tapa: tapa, n: n });
    }
    out.sort((a, b) => b.nombre.localeCompare(a.nombre));
    cache.put('lista', JSON.stringify(out), 600);
    return json_(out);
  }
  if (p.fotos) {
    const f = DriveApp.getFolderById(p.fotos);
    if (f.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK && f.getSharingAccess() !== DriveApp.Access.ANYONE) return json_([]);
    const ids = [], it = f.getFiles();
    while (it.hasNext()) { const x = it.next(); if (/^image\//.test(x.getMimeType())) ids.push({ id: x.getId(), nombre: x.getName() }); }
    ids.sort((a, b) => a.nombre.localeCompare(b.nombre));
    return json_({ nombre: f.getName(), fotos: ids.map(x => x.id) });
  }
  return json_({ ok: true, app: 'KMI' });
}
