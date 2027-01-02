// ID cards: a list of people (kept in the Google Sheet), a card design (front PNG plus text positions, and
// a back PNG shared by everyone) and export to PNG, PDF and ZIP. The event card in /id-card is used unless
// other files are uploaded; uploads and text positions are kept in this browser. No libraries.
// Uses can, fetchData, onePerEmail, decisionOf, attendanceOf and appendCell from index.html.
(function () {
  const ALL = 'All categories';
  const BACK = 'Back side';
  // The colour of the category lettering on the event card. The yellow is a little deep,
  // so that it can still be read on the white box.
  const COLOURS = {
    'Invitee': '#B8860B',
    'Speaker': '#EAB308',
    'Delegate': '#1E3A8A',
    'Media': '#800000',
    'Committee Member': '#800000'
  };
  const CATEGORIES = Object.keys(COLOURS);
  // Categories used before, and what those people are now.
  const RENAMED = { 'Participant': 'Delegate', 'Organiser': 'Committee Member' };
  const EVENT_FILES = { 'All categories': '/id-card/card-front.png', 'Back side': '/id-card/card-back.png' };
  const FIELDS = [['fullName', 'Name'], ['designation', 'Designation'], ['org', 'Organisation'],
    ['category', 'Category'], ['id', 'ID number']];
  // Positions and sizes are fractions of the card, so they fit a template of any resolution.
  // x and y are the centre of the text box; size and width are fractions of the card width.
  const LAYOUT = {
    fullName: { y: 0.548, size: 0.075, bold: true },
    designation: { y: 0.597, size: 0.034 },
    org: { y: 0.64, size: 0.042, bold: true },
    category: { y: 0.746, size: 0.058, bold: true, color: '#d97706' },
    id: { y: 0.677, size: 0.022 }
  };
  // How the lettering on the event card differs from the plain settings.
  const EVENT_STYLE = {
    fullName: { color: '#1f1f1f', caps: true, heavy: true, shadow: true, wrap: true },
    designation: { color: '#333333' },
    org: { color: '#111111' },
    category: { caps: true, heavy: true, width: 0.56 },
    id: { show: false, color: '#333333' }
  };
  const MAX_PIXELS = 2400;
  const $ = function (id) { return document.getElementById(id); };
  const preview = $('card-canvas');

  let people = [];
  const designs = {};
  let previewId = '';
  let sampleCategory = 'Delegate';
  let selected = 'fullName';
  let drag = null;
  let loading = null;
  let listed = false;

  function defaultFields() {
    const fields = {};
    FIELDS.forEach(function (field) {
      fields[field[0]] = Object.assign({ show: true, x: 0.5, width: 0.85, align: 'center', font: 'Montserrat',
        bold: false, color: '#1e3a8a' }, LAYOUT[field[0]], EVENT_STYLE[field[0]]);
    });
    return fields;
  }

  function say(text) {
    $('card-status').textContent = text;
  }

  // ---- Card designs, stored in this browser ----

  function database() {
    return new Promise(function (resolve, reject) {
      const request = indexedDB.open('pvbc-idcards', 1);
      request.onupgradeneeded = function () { request.result.createObjectStore('designs'); };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  async function transaction(mode, work) {
    const db = await database();
    return new Promise(function (resolve, reject) {
      const tx = db.transaction('designs', mode);
      const result = work(tx.objectStore('designs'));
      tx.oncomplete = function () { db.close(); resolve(result); };
      tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
    });
  }

  async function saveDesign(key) {
    const design = designs[key];
    try {
      await transaction('readwrite', function (store) {
        store.put({ blob: design.blob, fileName: design.fileName, widthMm: design.widthMm, fields: design.fields,
          builtIn: design.builtIn }, key);
      });
    } catch (error) {
      console.error(error);
      say('The design could not be saved in this browser. It will be lost when the page is closed.');
    }
  }

  // The event card's picture comes from the site each time; only its text positions are kept here.
  async function useEventCard(key) {
    const response = await fetch(EVENT_FILES[key]);
    if (!response.ok) {
      throw new Error('The event card could not be loaded.');
    }
    const blob = await response.blob();
    const image = await createImageBitmap(blob);
    designs[key] = Object.assign({ widthMm: 100, fields: defaultFields() }, designs[key],
      { blob: blob, image: image, fileName: 'event card', builtIn: true });
  }

  async function loadDesigns() {
    try {
      const found = await transaction('readonly', function (store) {
        return { keys: store.getAllKeys(), values: store.getAll() };
      });
      for (let index = 0; index < found.keys.result.length; index++) {
        const design = found.values.result[index];
        design.image = await createImageBitmap(design.blob);
        designs[found.keys.result[index]] = design;
      }
    } catch (error) {
      console.error(error);
      say('Designs saved in this browser could not be read.');
    }
    // Lettering drawn before its font has arrived would come out in another font.
    await Promise.all(['400', '700', '800'].map(function (weight) {
      return document.fonts.load(weight + ' 40px Montserrat').catch(console.error);
    }));
    for (const key in EVENT_FILES) {
      if (!designs[key] || designs[key].builtIn) {
        await useEventCard(key);
      }
    }
  }

  function designKey(category) {
    return designs[category] ? category : designs[ALL] ? ALL : '';
  }

  // ---- Drawing ----

  function boxOf(field, width, height) {
    const boxWidth = field.width * width;
    const boxHeight = field.size * width * 1.3;
    return { left: field.x * width - boxWidth / 2, top: field.y * height - boxHeight / 2, width: boxWidth, height: boxHeight };
  }

  function drawCard(canvas, design, person, editing) {
    const image = design.image;
    const scale = Math.min(1, MAX_PIXELS / Math.max(image.width, image.height));
    const width = Math.round(image.width * scale);
    const height = Math.round(image.height * scale);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, width, height);

    const colour = design.builtIn && COLOURS[person.category];

    FIELDS.forEach(function (item) {
      const field = design.fields[item[0]];
      const value = String(person[item[0]] || '');
      const text = field.caps ? value.toUpperCase() : value;
      if (!field.show || !text) {
        return;
      }
      const weight = field.bold ? (field.heavy ? '800 ' : 'bold ') : '';
      const font = function (size) { return weight + size + 'px "' + field.font + '", Arial, sans-serif'; };
      const room = field.width * width;
      let size = field.size * width;
      context.font = font(size);
      const widest = function (list) {
        return Math.max.apply(null, list.map(function (line) { return context.measureText(line).width; }));
      };
      let lines = [text];
      // A name that would have to shrink a lot goes on two lines of about equal width.
      const words = text.split(/\s+/);
      if (field.wrap && words.length > 1 && widest(lines) > room / 0.75) {
        const splits = words.slice(1).map(function (word, index) {
          return [words.slice(0, index + 1).join(' '), words.slice(index + 1).join(' ')];
        });
        lines = splits.sort(function (a, b) { return widest(a) - widest(b); })[0];
        size *= 0.75;
        context.font = font(size);
      }
      // Anything still too long is made smaller so that it stays inside its box.
      const measured = widest(lines);
      if (measured > room) {
        size *= room / measured;
        context.font = font(size);
      }
      const shift = field.align === 'left' ? -room / 2 : field.align === 'right' ? room / 2 : 0;
      context.fillStyle = colour && item[0] === 'category' ? colour : field.color;
      context.textAlign = field.align;
      context.textBaseline = 'middle';
      context.shadowColor = field.shadow ? 'rgba(0, 0, 0, 0.3)' : 'transparent';
      context.shadowOffsetX = context.shadowOffsetY = size * 0.05;
      context.shadowBlur = size * 0.08;
      lines.forEach(function (line, index) {
        const offset = (index - (lines.length - 1) / 2) * size * 1.1;
        context.fillText(line, field.x * width + shift, field.y * height + offset);
      });
      context.shadowColor = 'transparent';
    });

    if (editing) {
      const line = Math.max(1, width / 400);
      FIELDS.forEach(function (item) {
        const field = design.fields[item[0]];
        if (!field.show) {
          return;
        }
        const box = boxOf(field, width, height);
        const active = item[0] === selected;
        context.lineWidth = active ? line * 1.6 : line;
        context.setLineDash(active ? [] : [line * 4, line * 4]);
        context.strokeStyle = active ? '#e11d48' : 'rgba(100, 116, 139, 0.7)';
        context.strokeRect(box.left, box.top, box.width, box.height);
        if (active) {
          context.fillStyle = '#e11d48';
          context.fillRect(box.left + box.width - line * 6, box.top + box.height - line * 6, line * 12, line * 12);
        }
      });
      context.setLineDash([]);
    }
  }

  function previewPerson() {
    return people.find(function (person) { return person.id === previewId; })
      || { id: 'PVBC-SAMPLE-000', fullName: 'Dr. Sample Name', designation: 'Designation',
        org: 'Organisation', category: sampleCategory };
  }

  function currentKey() {
    return designKey(previewPerson().category);
  }

  let backUrl = '';

  function showBack() {
    const back = designs[BACK];
    const picture = $('card-back-preview');
    URL.revokeObjectURL(backUrl);
    backUrl = back ? URL.createObjectURL(back.blob) : '';
    picture.src = backUrl;
    picture.hidden = !back;
    $('card-back-remove').hidden = !back || Boolean(back.builtIn);
  }

  function draw() {
    const key = currentKey();
    preview.hidden = !key;
    $('card-empty').hidden = Boolean(key);
    $('card-controls').hidden = !key;
    if (!key) {
      return;
    }
    const design = designs[key];
    drawCard(preview, design, previewPerson(), true);
    $('card-editing').textContent = 'Editing the design for: ' + key + ' (' + design.fileName + ', '
      + design.image.width + ' × ' + design.image.height + ' px)';
  }

  function syncControls() {
    const key = currentKey();
    if (!key) {
      return;
    }
    const field = designs[key].fields[selected];
    $('card-field').value = selected;
    $('card-show').checked = field.show;
    $('card-bold').checked = field.bold;
    $('card-x').value = Math.round(field.x * 1000) / 10;
    $('card-y').value = Math.round(field.y * 1000) / 10;
    $('card-size').value = Math.round(field.size * 1000) / 10;
    $('card-box').value = Math.round(field.width * 1000) / 10;
    $('card-align').value = field.align;
    $('card-font').value = field.font;
    $('card-color').value = field.color;
    // On the event card the category's lettering follows the category colour.
    $('card-color').disabled = Boolean(designs[key].builtIn) && selected === 'category';
    $('card-mm').value = designs[key].widthMm;
  }

  function refresh() {
    draw();
    syncControls();
    showBack();
  }

  // ---- Moving and resizing on the preview ----

  function point(event) {
    const area = preview.getBoundingClientRect();
    const ratio = preview.width / area.width;
    return { x: (event.clientX - area.left) * ratio, y: (event.clientY - area.top) * ratio, ratio: ratio };
  }

  preview.addEventListener('pointerdown', function (event) {
    const fields = designs[currentKey()].fields;
    const at = point(event);
    const chosen = boxOf(fields[selected], preview.width, preview.height);
    const reach = 16 * at.ratio;
    if (fields[selected].show && Math.abs(at.x - chosen.left - chosen.width) < reach
      && Math.abs(at.y - chosen.top - chosen.height) < reach) {
      drag = { resize: true };
    } else {
      const inside = function (name) {
        const box = boxOf(fields[name], preview.width, preview.height);
        return fields[name].show && at.x >= box.left && at.x <= box.left + box.width
          && at.y >= box.top && at.y <= box.top + box.height;
      };
      // The field already chosen wins where two boxes overlap.
      const hit = [selected].concat(FIELDS.map(function (item) { return item[0]; }).reverse()).find(inside);
      if (!hit) {
        return;
      }
      selected = hit;
      drag = { dx: at.x - fields[hit].x * preview.width, dy: at.y - fields[hit].y * preview.height };
    }
    preview.setPointerCapture(event.pointerId);
    refresh();
  });

  const clamp = function (value, low, high) { return Math.min(high, Math.max(low, value)); };

  preview.addEventListener('pointermove', function (event) {
    if (!drag) {
      return;
    }
    const field = designs[currentKey()].fields[selected];
    const at = point(event);
    if (drag.resize) {
      field.width = clamp(Math.abs(at.x / preview.width - field.x) * 2, 0.05, 1);
      field.size = clamp(Math.abs(at.y - field.y * preview.height) * 2 / (1.3 * preview.width), 0.01, 0.3);
    } else {
      field.x = clamp((at.x - drag.dx) / preview.width, 0, 1);
      field.y = clamp((at.y - drag.dy) / preview.height, 0, 1);
    }
    refresh();
  });

  ['pointerup', 'pointercancel'].forEach(function (type) {
    preview.addEventListener(type, function () {
      if (drag) {
        drag = null;
        saveDesign(currentKey());
      }
    });
  });

  preview.addEventListener('keydown', function (event) {
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!move) {
      return;
    }
    event.preventDefault();
    const field = designs[currentKey()].fields[selected];
    field.x = clamp(field.x + move[0] * 0.002, 0, 1);
    field.y = clamp(field.y + move[1] * 0.002, 0, 1);
    refresh();
    saveDesign(currentKey());
  });

  // ---- Design controls ----

  FIELDS.forEach(function (field) { $('card-field').add(new Option(field[1], field[0])); });
  [ALL].concat(CATEGORIES).forEach(function (name) { $('card-for').add(new Option(name, name)); });
  CATEGORIES.forEach(function (name) {
    $('person-category').add(new Option(name, name));
    $('people-filter').add(new Option(name, name));
  });

  $('card-field').addEventListener('change', function () {
    selected = this.value;
    refresh();
  });

  const number = function (key, low, high) {
    return function (field, input) {
      if (input.value !== '') {
        field[key] = clamp(Number(input.value) / 100, low, high);
      }
    };
  };
  const controls = {
    'card-show': function (field, input) { field.show = input.checked; },
    'card-bold': function (field, input) { field.bold = input.checked; },
    'card-x': number('x', 0, 1),
    'card-y': number('y', 0, 1),
    'card-size': number('size', 0.01, 0.3),
    'card-box': number('width', 0.05, 1),
    'card-align': function (field, input) { field.align = input.value; },
    'card-font': function (field, input) { field.font = input.value; },
    'card-color': function (field, input) { field.color = input.value; }
  };
  Object.keys(controls).forEach(function (id) {
    $(id).addEventListener('input', function () {
      controls[id](designs[currentKey()].fields[selected], this);
      draw();
      saveDesign(currentKey());
    });
  });

  $('card-mm').addEventListener('input', function () {
    const value = Number(this.value);
    if (value >= 30 && value <= 300) {
      designs[currentKey()].widthMm = value;
      saveDesign(currentKey());
    }
  });

  // Shows a card that uses the design just changed.
  function previewDesign(key) {
    const match = people.find(function (person) { return designKey(person.category) === key; });
    previewId = match ? match.id : '';
    sampleCategory = key === ALL ? (CATEGORIES.find(function (name) { return !designs[name]; }) || 'Delegate') : key;
    renderPeople();
    refresh();
  }

  $('card-file').addEventListener('change', async function () {
    const file = this.files[0];
    if (!file) {
      return;
    }
    const key = $('card-for').value;
    try {
      if (file.type !== 'image/png') {
        throw new Error('Choose a PNG file.');
      }
      const image = await createImageBitmap(file);
      // A replaced template keeps its text positions; a new one starts from the general design.
      const earlier = designs[key] || designs[ALL];
      designs[key] = { blob: file, fileName: file.name, image: image,
        widthMm: earlier ? earlier.widthMm : 90,
        fields: earlier ? JSON.parse(JSON.stringify(earlier.fields)) : defaultFields() };
      say('Template added. Drag the text on the card to place it.');
      await saveDesign(key);
      previewDesign(key);
    } catch (error) {
      say(error.message);
    }
    this.value = '';
  });

  $('card-remove').addEventListener('click', async function () {
    const key = $('card-for').value;
    if (!designs[key] || designs[key].builtIn) {
      say(designs[key] ? 'This is the built-in event card.' : 'There is no separate design for ' + key + '.');
      return;
    }
    if (!window.confirm('Remove the design for ' + key + ', including its text positions?')) {
      return;
    }
    delete designs[key];
    await transaction('readwrite', function (store) { store.delete(key); });
    say('Removed the design for ' + key + '.');
    if (key === ALL) {
      await useEventCard(ALL).catch(function (error) { say(error.message); });
    }
    refresh();
  });

  $('card-back-file').addEventListener('change', async function () {
    const file = this.files[0];
    if (!file) {
      return;
    }
    try {
      if (file.type !== 'image/png') {
        throw new Error('Choose a PNG file.');
      }
      designs[BACK] = { blob: file, fileName: file.name, image: await createImageBitmap(file) };
      say('Back side added. It is used on every card.');
      await saveDesign(BACK);
      showBack();
    } catch (error) {
      say(error.message);
    }
    this.value = '';
  });

  $('card-back-remove').addEventListener('click', async function () {
    if (!window.confirm('Go back to the event\'s back side on all cards?')) {
      return;
    }
    delete designs[BACK];
    await transaction('readwrite', function (store) { store.delete(BACK); });
    say('The event back side is in use again.');
    await useEventCard(BACK).catch(function (error) { say(error.message); });
    showBack();
  });

  $('card-person').addEventListener('change', function () {
    previewId = this.value;
    refresh();
  });

  // ---- People ----

  async function peopleRequest(change) {
    const response = await fetch('/api/people', change
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) }
      : undefined);
    if (response.status === 401) {
      window.location.assign('/login');
    }
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error);
    }
    people = data.rows.map(function (person) {
      const renamed = RENAMED[person.category];
      return renamed ? Object.assign({}, person, { category: renamed }) : person;
    });
    listed = true;
    renderPeople();
    draw();
  }

  function shownPeople() {
    const category = $('people-filter').value;
    const search = $('people-search').value.trim().toLowerCase();
    return people.filter(function (person) {
      return (!category || person.category === category)
        && (!search || (person.fullName + ' ' + person.org + ' ' + person.id).toLowerCase().includes(search));
    });
  }

  function button(label, action) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'filter-button';
    element.textContent = label;
    element.addEventListener('click', action);
    return element;
  }

  function renderPeople() {
    const list = shownPeople();
    $('people-count').textContent = String(list.length);
    const tbody = $('people-rows');
    tbody.replaceChildren();
    list.forEach(function (person) {
      const row = document.createElement('tr');
      [person.fullName, person.designation, person.org, person.category, person.id].forEach(function (text) {
        appendCell(row, text || '—');
      });
      const actions = document.createElement('div');
      actions.className = 'filters';
      actions.append(
        button('Preview', function () {
          previewId = person.id;
          $('card-person').value = person.id;
          refresh();
          $('card-studio').scrollIntoView({ block: 'start' });
        }),
        button('PNG', function () { exportOne(person, 'png'); }),
        button('PDF', function () { exportOne(person, 'pdf'); }),
        button('Edit', function () { edit(person); }),
        button('Remove', async function () {
          if (window.confirm('Remove ' + person.fullName + ' from the ID card list?')) {
            try {
              await peopleRequest({ remove: person.id });
              say('Removed ' + person.fullName + '.');
            } catch (error) {
              say(error.message);
            }
          }
        })
      );
      appendCell(row, actions);
      tbody.appendChild(row);
    });
    if (!list.length) {
      const row = document.createElement('tr');
      const cell = appendCell(row, people.length ? 'Nobody matches.' : 'Nobody added yet.');
      cell.className = 'empty-table';
      cell.colSpan = 6;
      tbody.appendChild(row);
    }

    const chooser = $('card-person');
    chooser.replaceChildren(new Option('Sample person', ''));
    people.forEach(function (person) {
      chooser.add(new Option(person.fullName + ' (' + person.category + ')', person.id));
    });
    chooser.value = previewId;
  }

  let editingId = '';

  function edit(person) {
    editingId = person ? person.id : '';
    $('person-form').reset();
    if (person) {
      $('person-name').value = person.fullName;
      $('person-designation').value = person.designation;
      $('person-org').value = person.org;
      $('person-category').value = person.category;
      $('person-form').scrollIntoView({ block: 'center' });
      $('person-name').focus();
    }
    $('person-save').textContent = person ? 'Save changes' : 'Add person';
    $('person-cancel').hidden = !person;
  }

  $('person-cancel').addEventListener('click', function () { edit(null); });

  async function add(list) {
    // The server takes at most 500 people at a time.
    for (let start = 0; start < list.length; start += 500) {
      await peopleRequest({ people: list.slice(start, start + 500) });
    }
  }

  $('person-form').addEventListener('submit', async function (event) {
    event.preventDefault();
    const person = { id: editingId, fullName: $('person-name').value.trim(), designation: $('person-designation').value.trim(),
      org: $('person-org').value.trim(), category: $('person-category').value };
    $('person-save').disabled = true;
    try {
      await add([person]);
      say('Saved ' + person.fullName + '.');
      const category = person.category;
      edit(null);
      $('person-category').value = category;
    } catch (error) {
      say(error.message);
    }
    $('person-save').disabled = false;
  });

  // One person per line: name, designation, organisation. Columns copied from Excel are tab separated.
  $('bulk-add').addEventListener('click', async function () {
    const category = $('person-category').value;
    const list = $('bulk-text').value.split('\n').map(function (line) {
      const parts = line.split(line.includes('\t') ? '\t' : ',').map(function (part) { return part.trim(); });
      return { fullName: parts[0], designation: parts[1] || '', org: parts.slice(2).join(', '), category: category };
    }).filter(function (person) { return person.fullName; });
    if (!list.length || !window.confirm('Add ' + list.length + ' people as ' + category + '?')) {
      return;
    }
    this.disabled = true;
    try {
      await add(list);
      $('bulk-text').value = '';
      say('Added ' + list.length + ' people as ' + category + '.');
    } catch (error) {
      say(error.message);
    }
    this.disabled = false;
  });

  // Adds people from a form's responses, leaving out anyone already on the list.
  async function importFrom(control, path, choose) {
    control.disabled = true;
    say('Reading the sheet…');
    try {
      const data = await fetchData(path);
      const same = function (person) { return (person.fullName + '|' + person.org).trim().toLowerCase(); };
      const ids = new Set(people.map(function (person) { return person.id; }));
      const names = new Set(people.map(same));
      const repeated = [];
      const list = choose(data.rows).filter(function (person) {
        if (ids.has(person.id)) {
          return false;
        }
        if (names.has(same(person))) {
          repeated.push(person.fullName);
          return false;
        }
        names.add(same(person));
        return true;
      });
      await add(list);
      say('Added ' + list.length + ' people.' + (repeated.length
        ? ' Left out, same name and organisation already listed: ' + repeated.join(', ') + '.' : ''));
    } catch (error) {
      say(error.message);
    }
    control.disabled = false;
  }

  const limit = function (value, length) { return String(value || '').trim().slice(0, length); };
  const fromForm = function (record, designation, category) {
    return { id: String(record.id), fullName: limit(record.fullName, 100), designation: limit(designation, 150),
      org: limit(record.org, 150), category: category };
  };

  $('import-registrations').addEventListener('click', function () {
    importFrom(this, '/api/registrations', function (rows) {
      return onePerEmail(rows, decisionOf)
        .filter(function (record) { return decisionOf(record) === 'Approved'; })
        .map(function (record) { return fromForm(record, record.designation || record.role, 'Delegate'); });
    });
  });

  $('import-rsvp').addEventListener('click', function () {
    importFrom(this, '/api/responses', function (rows) {
      return onePerEmail(rows)
        .filter(function (record) { return attendanceOf(record) === 'Accepted'; })
        .map(function (record) { return fromForm(record, record.title, 'Invitee'); });
    });
  });

  $('people-filter').addEventListener('change', renderPeople);
  $('people-search').addEventListener('input', renderPeople);

  // ---- Export ----

  const encoder = new TextEncoder();

  function toBlob(canvas, type) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('The image could not be made.'));
        }
      }, type, 0.95);
    });
  }

  const bytesOf = async function (blob) { return new Uint8Array(await blob.arrayBuffer()); };

  // People saved under a category that no longer exists get no card until it is changed.
  function retired(person) {
    return !COLOURS[person.category];
  }

  function cardCanvas(person) {
    if (retired(person)) {
      throw new Error(person.category + ' is no longer a category. Edit ' + person.fullName
        + ' on the ID Cards page and choose another.');
    }
    const design = designs[designKey(person.category)];
    if (!design) {
      throw new Error('Upload a PNG template for ' + person.category + ' (or for All categories) on the ID Cards page first.');
    }
    const canvas = document.createElement('canvas');
    drawCard(canvas, design, person, false);
    return { canvas: canvas, design: design };
  }

  // A PNG holds one side. Its print size is written into the file, so that it prints at the card's width.
  async function pngFile(canvas, widthMm) {
    const png = await bytesOf(await toBlob(canvas, 'image/png'));
    const chunk = new Uint8Array(21);
    const view = new DataView(chunk.buffer);
    const perMetre = Math.round(canvas.width * 1000 / widthMm);
    view.setUint32(0, 9);
    chunk.set(encoder.encode('pHYs'), 4);
    view.setUint32(8, perMetre);
    view.setUint32(12, perMetre);
    chunk[16] = 1;
    view.setUint32(17, crc32(chunk.subarray(4, 17)));
    // The print size goes straight after the 33 bytes of signature and header.
    return new Blob([png.subarray(0, 33), chunk, png.subarray(33)], { type: 'image/png' });
  }

  function backCanvas() {
    const image = designs[BACK].image;
    const scale = Math.min(1, MAX_PIXELS / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  // A PDF page holds one side of a card as a JPEG, at the card's printed size.
  async function pdfPage(source, widthMm) {
    const scale = Math.min(1, MAX_PIXELS / Math.max(source.width, source.height));
    const flat = document.createElement('canvas');
    flat.width = Math.round(source.width * scale);
    flat.height = Math.round(source.height * scale);
    const context = flat.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, flat.width, flat.height);
    context.drawImage(source, 0, 0, flat.width, flat.height);
    const width = widthMm * 72 / 25.4;
    return { jpeg: await bytesOf(await toBlob(flat, 'image/jpeg')), pixels: [flat.width, flat.height],
      width: width.toFixed(2), height: (width * flat.height / flat.width).toFixed(2) };
  }

  // The front page and, if there is one, the back page. backs keeps the back pages already made,
  // so a PDF of many cards stores the back picture only once.
  async function pdfPages(person, backs) {
    const card = cardCanvas(person);
    const widthMm = card.design.widthMm;
    const pages = [await pdfPage(card.canvas, widthMm)];
    if (designs[BACK]) {
      backs[widthMm] = backs[widthMm] || await pdfPage(designs[BACK].image, widthMm);
      pages.push(backs[widthMm]);
    }
    return pages;
  }

  function makePdf(pages) {
    const parts = [];
    const offsets = [];
    let length = 0;
    const add = function (data) {
      const bytes = typeof data === 'string' ? encoder.encode(data) : data;
      parts.push(bytes);
      length += bytes.length;
    };
    const object = function (number, head, stream) {
      offsets[number] = length;
      add(number + ' 0 obj\n');
      if (stream) {
        add('<< ' + head + ' /Length ' + stream.length + ' >>\nstream\n');
        add(stream);
        add('\nendstream');
      } else {
        add(head);
      }
      add('\nendobj\n');
    };
    add('%PDF-1.4\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    let next = 3;
    const pictures = new Map();
    const kids = pages.map(function (page) {
      const number = next++;
      const drawing = next++;
      let picture = pictures.get(page.jpeg);
      if (!picture) {
        picture = next++;
        pictures.set(page.jpeg, picture);
        object(picture, '/Type /XObject /Subtype /Image /Width ' + page.pixels[0] + ' /Height ' + page.pixels[1]
          + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', page.jpeg);
      }
      object(number, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + page.width + ' ' + page.height + '] '
        + '/Resources << /XObject << /Card ' + picture + ' 0 R >> >> /Contents ' + drawing + ' 0 R >>');
      object(drawing, '', encoder.encode('q ' + page.width + ' 0 0 ' + page.height + ' 0 0 cm /Card Do Q'));
      return number + ' 0 R';
    });
    object(2, '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + kids.join(' ') + '] >>');
    const table = length;
    add('xref\n0 ' + next + '\n0000000000 65535 f \n');
    for (let number = 1; number < next; number++) {
      add(String(offsets[number]).padStart(10, '0') + ' 00000 n \n');
    }
    add('trailer\n<< /Size ' + next + ' /Root 1 0 R >>\nstartxref\n' + table + '\n%%EOF');
    return new Blob(parts, { type: 'application/pdf' });
  }

  const CRC = Array.from({ length: 256 }, function (unused, index) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    return value >>> 0;
  });

  function crc32(bytes) {
    let value = 0xffffffff;
    for (let index = 0; index < bytes.length; index++) {
      value = CRC[(value ^ bytes[index]) & 0xff] ^ (value >>> 8);
    }
    return (value ^ 0xffffffff) >>> 0;
  }

  // A ZIP without compression: PNG and PDF cards are already compressed.
  function makeZip(files) {
    const parts = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;
    // Each entry is [value, number of bytes], written little-endian.
    const record = function (entries) {
      const bytes = [];
      entries.forEach(function (entry) {
        for (let index = 0; index < entry[1]; index++) {
          bytes.push((entry[0] >>> (8 * index)) & 0xff);
        }
      });
      return new Uint8Array(bytes);
    };
    files.forEach(function (file) {
      const name = encoder.encode(file.name);
      // Flags 0x0800 mark the file name as UTF-8; 0x21 is the date 1 January 1980.
      const shared = [[20, 2], [0x0800, 2], [0, 2], [0, 2], [0x21, 2], [crc32(file.bytes), 4],
        [file.bytes.length, 4], [file.bytes.length, 4], [name.length, 2], [0, 2]];
      const local = record([[0x04034b50, 4]].concat(shared));
      const central = record([[0x02014b50, 4], [20, 2]].concat(shared, [[0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]));
      parts.push(local, name, file.bytes);
      directory.push(central, name);
      offset += local.length + name.length + file.bytes.length;
      directorySize += central.length + name.length;
    });
    const end = record([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2],
      [directorySize, 4], [offset, 4], [0, 2]]);
    return new Blob(parts.concat(directory, [end]), { type: 'application/zip' });
  }

  function fileName(person, extension) {
    return (person.category + '_' + person.fullName + '_' + person.id).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
      .replace(/\s+/g, ' ') + '.' + extension;
  }

  function download(blob, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(link.href); }, 60000);
  }

  // The files for one card: a PDF with both sides, or a PNG for each side.
  async function cardFiles(person, type, backs) {
    const name = fileName(person, type);
    if (type === 'pdf') {
      return [{ name: name, blob: makePdf(await pdfPages(person, backs)) }];
    }
    const card = cardCanvas(person);
    const widthMm = card.design.widthMm;
    const front = await pngFile(card.canvas, widthMm);
    if (!designs[BACK]) {
      return [{ name: name, blob: front }];
    }
    backs[widthMm] = backs[widthMm] || await pngFile(backCanvas(), widthMm);
    return [{ name: name.replace(/\.png$/, '_front.png'), blob: front },
      { name: name.replace(/\.png$/, '_back.png'), blob: backs[widthMm] }];
  }

  async function downloadCard(person, type) {
    const files = await cardFiles(person, type, {});
    files.forEach(function (file) { download(file.blob, file.name); });
    return files.map(function (file) { return file.name; }).join(' and ');
  }

  async function exportOne(person, type) {
    try {
      say('Downloaded ' + await downloadCard(person, type));
    } catch (error) {
      say(error.message);
    }
  }

  // kind: 'png' or 'pdf' is one file per person in a ZIP; 'sheet' is one PDF with a page per person.
  async function exportAll(control, kind) {
    const list = shownPeople();
    if (!list.length) {
      say('There is nobody in the list to export.');
      return;
    }
    const old = list.filter(retired);
    if (old.length) {
      say(old.length + ' people are in a category that no longer exists (' + Array.from(new Set(old.map(function (person) {
        return person.category;
      }))).join(', ') + '). Edit or remove them, or choose a category in the filter.');
      return;
    }
    const missing = list.find(function (person) { return !designKey(person.category); });
    if (missing) {
      say('Upload a PNG template for ' + missing.category + ' (or for All categories) first.');
      return;
    }
    const all = document.querySelectorAll('.card-export');
    all.forEach(function (item) { item.disabled = true; });
    try {
      const results = [];
      const backs = {};
      for (let index = 0; index < list.length; index++) {
        say('Making card ' + (index + 1) + ' of ' + list.length + '…');
        const person = list[index];
        if (kind === 'sheet') {
          results.push.apply(results, await pdfPages(person, backs));
        } else {
          const files = await cardFiles(person, kind, backs);
          for (let side = 0; side < files.length; side++) {
            results.push({ name: files[side].name, bytes: await bytesOf(files[side].blob) });
          }
        }
      }
      if (kind === 'sheet') {
        download(makePdf(results), 'pvbc-id-cards.pdf');
      } else {
        download(makeZip(results), 'pvbc-id-cards-' + kind + '.zip');
      }
      say('Downloaded ' + list.length + ' cards.');
    } catch (error) {
      console.error(error);
      say(error.message);
    }
    all.forEach(function (item) { item.disabled = false; });
  }

  $('export-png').addEventListener('click', function () { exportAll(this, 'png'); });
  $('export-pdf').addEventListener('click', function () { exportAll(this, 'pdf'); });
  $('export-sheet').addEventListener('click', function () { exportAll(this, 'sheet'); });

  function ready() {
    if (!loading) {
      loading = loadDesigns().catch(function (error) {
        console.error(error);
        say('Designs saved in this browser could not be read.');
      });
    }
    return loading;
  }

  // The PNG and PDF buttons beside a name in the RSVP and Registrations tables.
  window.idCardButtons = function (record, form) {
    const box = document.createElement('div');
    box.className = 'card-buttons';
    ['png', 'pdf'].forEach(function (type) {
      const label = 'ID ' + type.toUpperCase();
      const control = button(label, async function () {
        control.disabled = true;
        control.textContent = 'Making…';
        try {
          await ready();
          // Details corrected on the ID Cards page are used in place of the form's.
          if (!listed) {
            await peopleRequest().catch(console.error);
          }
          const person = people.find(function (entry) { return entry.id === String(record.id); })
            || (form === 'rsvp' ? fromForm(record, record.title, 'Invitee')
              : fromForm(record, record.designation || record.role, 'Delegate'));
          await downloadCard(person, type);
        } catch (error) {
          window.alert(error.message);
        }
        control.textContent = label;
        control.disabled = false;
      });
      box.appendChild(control);
    });
    return box;
  };

  // Called each time the ID Cards page is opened.
  window.openIdCards = async function () {
    ready();
    renderPeople();
    // The list and the saved templates load side by side, so neither waits for the other.
    loading.then(refresh);
    try {
      await peopleRequest();
    } catch (error) {
      say(error.message);
    }
  };
})();
