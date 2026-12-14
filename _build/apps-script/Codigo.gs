/**
 * Kilómetro Infinito: inscripciones y fotos de la web.
 * Se pega en una hoja de cálculo de Google (de Adrián o de Toribio) (Extensiones > Apps Script) y se publica como "App web".
 * Hace dos cosas:
 *  1. Recibe cada inscripción de la web: guarda el comprobante en Drive, agrega una fila a la planilla
 *     de esa carrera (la de Adrián o la que comparte con el organizador) y le avisa a Adrián por mail.
 *  2. Le pasa a la web la lista de fotos de cada carrera, sacada de una carpeta de Drive.
 *  3. Le escribe al corredor: un mail apenas se anota, con el cronograma de la carrera. Es la respuesta definitiva.
 *     Los que Adrián pasa de "Pendiente" a "Confirmado" aparecen en la lista pública.
 *  4. Arma sola, por carrera, una pestaña con los confirmados ordenados por categoría.
 * Los pagos los sigue revisando Adrián a mano.
 * Después de pegar una versión nueva: correr UNA VEZ la función instalar (botón ▶ Ejecutar).
 */

const CARPETA_COMPROBANTES = 'KMI - Comprobantes';
const CARPETA_FOTOS = 'KMI - Fotos de carreras';
const MAX_MB = 9;
// Orden en que nace cada pestaña. Después Adrián puede mover las columnas como quiera: el código busca cada una por su título.
const COLUMNAS = ['Fecha', 'Estado', 'Apellido', 'Nombre', 'Ciudad', 'DNI', 'Nacimiento', 'Categoría', 'Edad', 'Monto', 'Celular', 'Mail', 'Equipo', 'Pareja o posta', 'Comprobante', 'Comentarios', 'Mail al corredor'];
// Si alguna de estas se borra, se vuelve a agregar al final.
const IMPRESCINDIBLES = ['Estado', 'Apellido', 'Nombre', 'Categoría', 'Mail', 'Comprobante', 'Mail al corredor'];
// La categoría va por la edad al 31 de diciembre de este año, salvo que la carrera diga otro.
const ANIO = 2027;
// El mail de "recibimos tu inscripción" ya es la respuesta definitiva. Con true, además sale otro al pasar a Confirmado.
const MAIL_AL_CONFIRMAR = false;
const ESTADOS = ['Pendiente', 'Confirmado', 'Rechazado'];

function carpeta_(nombre, padre) {
  const it = padre ? padre.getFoldersByName(nombre) : DriveApp.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : (padre ? padre.createFolder(nombre) : DriveApp.createFolder(nombre));
}

const AVISAR_POR_MAIL = true;
// A quién le llegan los avisos. Vacío = a la cuenta de Google donde está instalado esto.
// Si lo instala Toribio en su cuenta, acá va el mail de Adrián (y la planilla se le comparte).
const MAILS_AVISO = 'kminfinito@yahoo.com.ar';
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
function clave_(t) {
  const k = String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  return /^edad\b/.test(k) ? 'edad' : k;
}

// { 'apellido': 3, 'mail': 12, ... } según los títulos de la fila 1, estén en el orden que estén
function columnas_(hoja) {
  const n = hoja.getLastColumn(), out = {};
  if (n) hoja.getRange(1, 1, 1, n).getValues()[0].forEach((t, i) => { const k = clave_(t); if (k && !out[k]) out[k] = i + 1; });
  return out;
}

function tituloEdad_(anio) { return 'Edad al 31/12/' + String(anio).slice(-2); }

// Edad al 31 de diciembre del año de la carrera. nac puede ser una fecha de la planilla o un texto (1971-07-21 o 21/07/1971).
function edad_(nac, anio, zona) {
  const t = nac instanceof Date ? Utilities.formatDate(nac, zona, 'yyyy') : String(nac);
  const m = t.match(/(19|20)\d\d/), e = m ? anio - Number(m[0]) : NaN;
  return e >= 0 && e < 110 ? e : '';
}

function prepararHoja_(hoja, anio) {
  if (hoja.getLastRow() === 0) {
    hoja.getRange(1, 1, 1, COLUMNAS.length).setValues([COLUMNAS.map(c => c === 'Edad' ? tituloEdad_(anio || ANIO) : c)]);
    hoja.setFrozenRows(1);
  }
  let col = columnas_(hoja);
  IMPRESCINDIBLES.forEach(c => { if (!col[clave_(c)]) { hoja.getRange(1, hoja.getLastColumn() + 1).setValue(c); col = columnas_(hoja); } });
  hoja.getRange(1, 1, 1, hoja.getLastColumn()).setFontWeight('bold');
  // La columna Estado es una listita: Pendiente / Confirmado / Rechazado
  const regla = SpreadsheetApp.newDataValidation().requireValueInList(ESTADOS, true).setAllowInvalid(true).build();
  hoja.getRange(2, col.estado, hoja.getMaxRows() - 1, 1).setDataValidation(regla);
  return col;
}

// Pestañas hechas antes del 14/12/2026: "Rama" pasa a ser la edad y se borra "Modalidad" (pedido de Adrián; la categoría ya dice las dos cosas).
function migrarHoja_(hoja) {
  let col = columnas_(hoja);
  if (hoja.getLastRow() === 1 && (col.rama || col.modalidad)) {   // vacía: solo se cambian los títulos
    hoja.getRange(1, 1, 1, hoja.getLastColumn()).clearContent();
    hoja.getRange(1, 1, 1, COLUMNAS.length).setValues([COLUMNAS.map(c => c === 'Edad' ? tituloEdad_(ANIO) : c)]);
    return;
  }
  if (col.rama && !col.edad) {
    const n = hoja.getLastRow() - 1, zona = hoja.getParent().getSpreadsheetTimeZone();
    const nac = hoja.getRange(2, col.nacimiento, n, 1).getValues();
    hoja.getRange(1, col.rama).setValue(tituloEdad_(ANIO));
    hoja.getRange(2, col.rama, n, 1).setValues(nac.map(v => [edad_(v[0], ANIO, zona)]));
    col = columnas_(hoja);
  }
  if (col.modalidad) hoja.deleteColumn(col.modalidad);
}

function letra_(n) { let t = ''; while (n > 0) { const r = (n - 1) % 26; t = String.fromCharCode(65 + r) + t; n = (n - 1 - r) / 26; } return t; }

// Pestaña "<carrera> · por categoría": los confirmados ordenados por categoría. Se arma sola con una fórmula,
// que se vuelve a escribir si Adrián movió las columnas.
function pestanaCategorias_(libro, hoja) {
  const nombre = (hoja.getName().slice(0, 80) + ' · por categoría');
  const t = libro.getSheetByName(nombre) || libro.insertSheet(nombre, hoja.getIndex());
  const col = columnas_(hoja), ref = "'" + hoja.getName().replace(/'/g, "''") + "'";
  const ver = ['Categoría', 'Apellido', 'Nombre', 'Ciudad', 'Equipo'].filter(c => col[clave_(c)]), L = c => letra_(col[clave_(c)]);
  const f = `=QUERY(${ref}!A:${letra_(hoja.getLastColumn())}, "select ${ver.map(L).join(', ')} where ${L('Estado')} = 'Confirmado' order by ${L('Categoría')}, ${L('Apellido')} label ${ver.map(c => `${L(c)} '${c}'`).join(', ')}", 1)`;
  if (t.getRange('A1').getFormula() === f) return;
  t.clearContents();
  t.getRange('A1').setFormula(f);
  t.setFrozenRows(1);
  t.getRange(1, 1, 1, 7).setFontWeight('bold');
}

// ---------------------------------------------------------------- Mails al corredor
function mailCorredor_(para, asunto, cuerpo) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(para)) return false;
  MailApp.sendEmail({ to: para, subject: asunto, body: cuerpo, name: NOMBRE_REMITENTE, replyTo: MAILS_AVISO || undefined });
  return true;
}

// Cronograma que manda la web: hasta 8 renglones cortos, sin links.
function cronograma_(lista) {
  return (Array.isArray(lista) ? lista : []).slice(0, 8).map(x => texto_(x, 110)).filter(x => x && !/https?:|www\.|@/i.test(x));
}

// Es la respuesta definitiva al corredor (pedido de Adrián, 14/12/2026). Si ve algo raro en el pago, le escribe él.
function mailRecibida_(f, carrera) {
  const cron = cronograma_(f.cronograma), lugar = cronograma_([f.lugar])[0];
  return mailCorredor_(f.mail, `Recibimos tu inscripción · ${carrera}`,
`Hola ${f.nombre},

Recibimos tu inscripción a ${carrera} y el comprobante de pago.
${f.categoria}${f.modalidad && f.categoria.indexOf(f.modalidad) < 0 ? ' · ' + f.modalidad : ''}${f.monto ? ' · $ ' + Number(f.monto).toLocaleString('es-AR') : ''}
${cron.length ? '\nCronograma:\n' + cron.map(x => '- ' + x).join('\n') + '\n' : ''}${lugar ? '\nLugar: ' + lugar + '\n' : ''}
Ya está todo, no tenés que hacer nada más. Si vemos algún problema con el pago, te escribimos.
Si tenés alguna duda, respondé este mail.

Nos vemos en la largada.
Kilómetro Infinito`);
}

function mailConfirmada_(f, carrera) {
  return mailCorredor_(f.mail, `Inscripción confirmada · ${carrera}`,
`Hola ${f.nombre},

Tu inscripción a ${carrera} está confirmada.
${f.categoria}

Nos vemos en la largada.
Si tenés alguna duda, respondé este mail.

Kilómetro Infinito`);
}

function ahora_() {
  return Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'dd/MM HH:mm');
}

// Cuando Adrián cambia el Estado de una fila a "Confirmado", le llega el mail al corredor (una sola vez).
// Si corrige o carga a mano un nacimiento, se recalcula la edad.
// La llama el disparador que crea instalar(). No se ejecuta a mano.
function alEditar(e) {
  const hoja = e.range.getSheet();
  if (hoja.getName() === 'Carreras' || / · por categoría$/.test(hoja.getName())) return;
  const col = columnas_(hoja);
  if (!col.estado || !col.mail || !col['mail al corredor']) return;
  const c0 = e.range.getColumn(), c1 = c0 + e.range.getNumColumns() - 1, toca = c => c && c >= c0 && c <= c1;
  if (!toca(col.estado) && !toca(col.nacimiento)) return;
  const r0 = Math.max(2, e.range.getRow()), r1 = Math.min(hoja.getLastRow(), e.range.getRow() + e.range.getNumRows() - 1);
  const ancho = hoja.getLastColumn();
  for (let r = r0; r <= r1; r++) {
    const v = hoja.getRange(r, 1, 1, ancho).getValues()[0], de = k => col[k] ? v[col[k] - 1] : '';
    if (toca(col.nacimiento) && col.edad) {
      const a = String(hoja.getRange(1, col.edad).getValue()).match(/(\d\d)\s*$/);
      hoja.getRange(r, col.edad).setValue(edad_(de('nacimiento'), a ? 2000 + Number(a[1]) : ANIO, hoja.getParent().getSpreadsheetTimeZone()));
    }
    if (!MAIL_AL_CONFIRMAR || !toca(col.estado) || String(de('estado')).trim() !== 'Confirmado') continue;
    const aviso = hoja.getRange(r, col['mail al corredor']);
    if (/confirmación/i.test(String(de('mail al corredor')))) continue;
    const f = { nombre: de('nombre'), categoria: de('categoria'), mail: String(de('mail')).trim() };
    try {
      const ok = mailConfirmada_(f, hoja.getName());
      aviso.setValue(ok ? `Confirmación enviada ${ahora_()}` : 'Mail inválido: avisale por WhatsApp');
    } catch (err) {
      aviso.setValue('No salió el mail (¿límite diario?): reintentá mañana cambiando el Estado');
    }
  }
  if (toca(col.estado)) pestanaCategorias_(hoja.getParent(), hoja);
}

// Correr UNA VEZ después de pegar el código: crea el disparador de alEditar y prepara las pestañas que ya existen.
function instalar() {
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'alEditar').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('alEditar').forSpreadsheet(libro).onEdit().create();
  libro.getSheets().forEach(h => {
    if (h.getName() === 'Carreras' || / · por categoría$/.test(h.getName())) return;
    const col = columnas_(h);
    if (!col.estado || !col.apellido) return;
    migrarHoja_(h);
    prepararHoja_(h);
    pestanaCategorias_(libro, h);
  });
}

// Pone las columnas de cada carrera en el orden de COLUMNAS (apellido, nombre, ciudad, DNI...). Las que agregó Adrián quedan al final.
function ordenar() {
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  libro.getSheets().forEach(h => {
    if (h.getName() === 'Carreras' || / · por categoría$/.test(h.getName()) || !columnas_(h).apellido) return;
    let destino = 1;
    COLUMNAS.forEach(c => {
      const actual = columnas_(h)[clave_(c)];
      if (!actual) return;
      if (actual !== destino) h.moveColumns(h.getRange(1, actual), destino);
      destino++;
    });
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
    const anio = Number(d.anio) >= 2026 && Number(d.anio) < 2100 ? Number(d.anio) : ANIO;
    const hoja = libro.getSheetByName(nombreHoja) || libro.insertSheet(nombreHoja);
    const col = prepararHoja_(hoja, anio);
    if (!destino) pestanaCategorias_(libro, hoja);
    if (col.edad && hoja.getRange(1, col.edad).getValue() !== tituloEdad_(anio)) hoja.getRange(1, col.edad).setValue(tituloEdad_(anio));
    const f = {
      fecha: new Date(), estado: 'Pendiente', apellido: texto_(d.apellido, 60), nombre: texto_(d.nombre, 60), ciudad: texto_(d.ciudad, 60),
      dni: "'" + dni, nacimiento: texto_(d.nac, 10), categoria: texto_(d.categoria, 40), edad: edad_(texto_(d.nac, 10), anio), monto: Number(d.monto) || '',
      celular: "'" + texto_(d.cel, 30), mail: texto_(d.mail, 80), equipo: texto_(d.equipo, 60), 'pareja o posta': texto_(d.pareja, 220),
      comprobante: archivo.getUrl(), comentarios: texto_(d.coment, 300), 'mail al corredor': ''
    };
    // Cada dato va a la columna que tiene su título; las columnas que agregue Adrián quedan vacías
    const fila = new Array(hoja.getLastColumn()).fill('');
    Object.keys(f).forEach(k => { if (col[k]) fila[col[k] - 1] = f[k]; });
    const filaN = hoja.getLastRow() + 1;
    if (filaN > hoja.getMaxRows()) hoja.insertRowsAfter(hoja.getMaxRows(), 50);
    hoja.getRange(filaN, 1, 1, fila.length).setValues([fila]);
    const modalidad = ({ comp: 'Competitiva', pro: 'PRO', grav: 'Gravel', promo: 'Promocional', prin: 'Principiantes', '5k': '5K', '10k': '10K' })[d.modalidad] || texto_(d.modalidad, 20);

    // Mail al corredor: "recibimos tu inscripción"
    const aviso = hoja.getRange(filaN, col['mail al corredor']);
    try {
      const ok = mailRecibida_({ nombre: f.nombre, categoria: f.categoria, modalidad: modalidad, monto: f.monto, mail: f.mail, cronograma: d.cronograma, lugar: texto_(d.lugar, 110) }, carrera);
      aviso.setValue(ok ? `Recibida enviada ${ahora_()}` : 'Mail inválido');
    } catch (e3) { aviso.setValue('No salió el mail de recibida'); }

    // Aviso por mail a Adrián (a la cuenta de Google donde está instalado esto)
    if (AVISAR_POR_MAIL) {
      try {
        MailApp.sendEmail(destinatarios_(), `Nueva inscripción: ${f.apellido} ${f.nombre} · ${carrera}`,
          `${f.apellido} ${f.nombre} (DNI ${dni}) se inscribió desde la web en ${carrera}.\n${f.categoria} · $ ${f.monto}\nCelular: ${texto_(d.cel, 30)} · Mail: ${f.mail}\n\nComprobante: ${f.comprobante}\nPlanilla: ${libro.getUrl()}`);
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
  const col = hoja ? columnas_(hoja) : {};
  if (col.estado && col.apellido && hoja.getLastRow() > 1) {
    out = hoja.getRange(2, 1, hoja.getLastRow() - 1, hoja.getLastColumn()).getValues().map(v => k => col[k] ? String(v[col[k] - 1]) : '')
      .filter(de => de('estado').trim() === 'Confirmado')
      .map(de => ({ apellido: de('apellido'), nombre: de('nombre'), categoria: de('categoria'), ciudad: de('ciudad'), equipo: de('equipo'), pareja: de('pareja o posta').split(' · ')[0] }));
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
