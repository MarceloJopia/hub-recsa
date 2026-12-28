(function () {
  "use strict";
  function render(container, sb, { saved = {}, contact } = {}) {
    var host = null,
      client = null,
      records = [],
      editingId = null,
      formOpen = false,
      searchText = saved.searchText || "",
      filterRelationship = saved.filterRelationship || "all",
      notice = "",
      noticeError = false;
    var relationships = {
      cliente: "Cliente",
      proveedor: "Proveedor",
      fabricante: "Fabricante",
      otro: "Otro",
    };
    function esc(v) {
      return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }
    function labelEntity(v) {
      return v === "empresa" ? "Empresa" : "Persona";
    }
    function setNotice(text, error) {
      notice = text || "";
      noticeError = !!error;
      draw();
    }
    function shell() {
      host.innerHTML =
        '<section class="contacts-page"><div class="contacts-toolbar"><div class="contacts-count" id="contactsCount">Cargando contactos…</div><button class="primary contacts-add" type="button" data-action="new">＋ Nuevo contacto</button></div><div class="contacts-controls"><label class="contacts-search">Buscar<input type="search" id="contactsSearch" placeholder="Nombre, correo, empresa o teléfono" value="' +
        esc(searchText) +
        '"></label>' +
        '<label class="contacts-filter">Tipo de contacto<select id="contactsFilter">' +
        '<option value="all">Todos</option>' +
        '<option value="cliente">Clientes</option>' +
        '<option value="proveedor">Proveedores</option>' +
        '<option value="fabricante">Fabricantes</option>' +
        '<option value="otro">Otros</option></select></label></div>' +
        '<div class="contacts-notice" id="contactsNotice" role="status" hidden></div>' +
        '<div class="contacts-list" id="contactsList">' +
        '<div class="contacts-empty" role="status"><span class="ui-spinner"></span> Cargando contactos…</div></div>' +
        '<div class="contacts-modal-host" id="contactsModalHost"></div></section>';
      host.onclick = handleClick;
      host.oninput = handleInput;
      host.onchange = handleChange;
      host.onsubmit = handleSubmit;
      host.onkeydown = function (e) {
        if (e.key === "Escape" && formOpen) {
          if (!HubUI.allowClose(host.querySelector(".contacts-modal"))) return;
          formOpen = false;
          editingId = null;
          draw();
        }
      };
    }
    function contactForm() {
      var p =
        editingId &&
        records.find(function (x) {
          return String(x.id) === String(editingId);
        });
      return (
        '<div class="contacts-modal-backdrop"><section class="contacts-modal" role="dialog" aria-modal="true" aria-labelledby="contactFormTitle"><button class="contacts-modal-close" type="button" data-action="cancel" aria-label="Cerrar">×</button><form id="contactForm"><span class="contacts-eyebrow">' +
        (p ? "EDITAR REGISTRO" : "NUEVO REGISTRO") +
        '</span><h2 id="contactFormTitle">' +
        (p ? "Editar contacto" : "Agregar contacto o empresa") +
        '</h2><p class="contacts-intro">Guarda clientes, proveedores, fabricantes y personas relacionadas con el taller.</p><div class="contacts-form-grid"><label>Nombre<input name="name" maxlength="160" required value="' +
        esc((p && p.name) || "") +
        '" placeholder="Nombre o razón social"></label><label>Correo electrónico<input name="email" type="email" maxlength="180" value="' +
        esc((p && p.email) || "") +
        '" placeholder="correo@ejemplo.cl"></label><label>Teléfono<input name="phone" type="tel" maxlength="40" value="' +
        esc((p && p.phone) || "") +
        '" placeholder="+56 9…"></label><label>Es<select name="entity_type"><option value="persona" ' +
        (!p || p.entity_type === "persona" ? "selected" : "") +
        '>Persona</option><option value="empresa" ' +
        (p && p.entity_type === "empresa" ? "selected" : "") +
        '>Empresa</option></select></label><label class="contacts-company-field"><span id="contactCompanyLabel">' +
        (p && p.entity_type === "empresa" ? "Contacto o representante" : "Empresa relacionada") +
        '</span><input name="company_name" maxlength="160" value="' +
        esc((p && p.company_name) || "") +
        '" placeholder="Empresa, taller u organización"></label><label>Relación<select name="relationship">' +
        Object.keys(relationships)
          .map(function (k) {
            return (
              '<option value="' +
              k +
              '" ' +
              ((p && p.relationship === k) || (!p && k === "otro") ? "selected" : "") +
              ">" +
              relationships[k] +
              "</option>"
            );
          })
          .join("") +
        '</select></label><label class="contacts-notes-field">Notas<textarea name="notes" maxlength="1000" rows="3" placeholder="Productos, especialidad u otra información útil">' +
        esc((p && p.notes) || "") +
        '</textarea></label></div><div class="contacts-form-actions"><button class="secondary" type="button" data-action="cancel">Cancelar</button><button class="primary" type="submit">' +
        (p ? "Guardar cambios" : "Guardar contacto") +
        "</button></div></form></section></div>"
      );
    }
    function visibleRecords() {
      var q = searchText.trim().toLocaleLowerCase("es");
      return records
        .filter(function (x) {
          var rel = filterRelationship === "all" || x.relationship === filterRelationship;
          var text = [x.name, x.email, x.phone, x.company_name, x.notes]
            .join(" ")
            .toLocaleLowerCase("es");
          return rel && HubUI.matches(q, text);
        })
        .sort(function (a, b) {
          return String(a.name).localeCompare(String(b.name), "es");
        });
    }
    function drawList() {
      var list = host.querySelector("#contactsList"),
        count = host.querySelector("#contactsCount");
      if (!list) return;
      var visible = visibleRecords();
      if (count)
        count.textContent = records.length + (records.length === 1 ? " contacto" : " contactos");
      var filter = host.querySelector("#contactsFilter");
      if (filter) filter.value = filterRelationship;
      if (!visible.length) {
        list.innerHTML =
          '<div class="contacts-empty">' +
          (records.length
            ? "No hay contactos que coincidan con la búsqueda."
            : "Aún no hay contactos. Agrega clientes, proveedores o fabricantes.") +
          "</div>";
        return;
      }
      list.innerHTML =
        '<div class="contacts-table-wrap"><table class="contacts-table"><thead><tr><th>Nombre</th><th>Correo</th><th>Teléfono</th><th>Persona / empresa</th><th>Relación</th><th></th></tr></thead><tbody>' +
        visible
          .map(function (x) {
            return (
              "<tr><td><strong>" +
              esc(x.name) +
              "</strong>" +
              (x.company_name ? "<small>" + esc(x.company_name) + "</small>" : "") +
              "</td><td>" +
              (x.email
                ? '<a href="mailto:' + esc(x.email) + '">' + esc(x.email) + "</a>"
                : '<span class="contacts-muted">—</span>') +
              "</td><td>" +
              (x.phone
                ? '<a href="tel:' + esc(x.phone) + '">' + esc(x.phone) + "</a>"
                : '<span class="contacts-muted">—</span>') +
              '</td><td><span class="contacts-pill">' +
              labelEntity(x.entity_type) +
              '</span></td><td><span class="contacts-tag ' +
              esc(x.relationship) +
              '">' +
              esc(relationships[x.relationship] || "Otro") +
              '</span></td><td class="contacts-row-actions"><button type="button" data-action="edit" data-id="' +
              esc(x.id) +
              '">Editar</button><button type="button" class="danger" data-action="delete" data-id="' +
              esc(x.id) +
              '">Eliminar</button></td></tr>'
            );
          })
          .join("") +
        "</tbody></table></div>";
    }
    function draw() {
      if (!host) return;
      var box = host.querySelector("#contactsNotice");
      if (box) {
        box.textContent = notice;
        box.className = "contacts-notice" + (noticeError ? " error" : "");
        box.hidden = !notice;
      }
      drawList();
      var modal = host.querySelector("#contactsModalHost");
      if (modal && (!formOpen || !modal.firstElementChild))
        modal.innerHTML = formOpen ? contactForm() : "";
    }
    async function load() {
      if (!host) return;
      if (!client || !client.auth) {
        records = [];
        notice = "Inicia sesión para usar la agenda compartida.";
        noticeError = true;
        draw();
        return;
      }
      try {
        var auth = await client.auth.getUser();
        if (!auth.data || !auth.data.user)
          throw new Error("Inicia sesión para ver los contactos del equipo.");
        var r = await client
          .from("hub_contacts")
          .select(
            "id,name,email,phone,entity_type,company_name,relationship,notes,created_at,updated_at",
          )
          .order("name", { ascending: true });
        if (r.error)
          throw new Error(
            "No se pudieron cargar los contactos. Revisa la conexión o vuelve a intentarlo.",
          );
        records = r.data || [];
        host.lastUpdated?.();
        notice = "";
        noticeError = false;
        draw();
        if (contact) {
          const row = host.querySelector('[data-id="' + CSS.escape(contact.id) + '"]')?.closest("tr");
          if (row) row.classList.add("hub-target");
          contact = null;
        }
      } catch (e) {
        records = [];
        notice = e.message || "No se pudieron cargar los contactos.";
        noticeError = true;
        draw();
      }
    }
    function handleInput(e) {
      if (e.target.id === "contactsSearch") {
        searchText = e.target.value;
        drawList();
      }
    }
    function handleChange(e) {
      if (e.target.id === "contactsFilter") {
        filterRelationship = e.target.value;
        drawList();
      }
      if (e.target.name === "entity_type") {
        var label = host.querySelector("#contactCompanyLabel");
        if (label)
          label.textContent =
            e.target.value === "empresa" ? "Contacto o representante" : "Empresa relacionada";
      }
    }
    function handleClick(e) {
      if ((e.target.matches(".contacts-modal-backdrop") || e.target.closest('[data-action="cancel"]')) &&
          !HubUI.allowClose(host.querySelector(".contacts-modal"))) return;
      if (e.target.classList && e.target.classList.contains("contacts-modal-backdrop")) {
        formOpen = false;
        editingId = null;
        draw();
        return;
      }
      var b = e.target.closest("[data-action]");
      if (!b) return;
      if (b.dataset.action === "new") {
        editingId = null;
        formOpen = true;
        draw();
        var name = host.querySelector('#contactForm [name="name"]');
        if (name) name.focus();
      } else if (b.dataset.action === "cancel") {
        formOpen = false;
        editingId = null;
        draw();
      } else if (b.dataset.action === "edit") {
        editingId = b.dataset.id;
        formOpen = true;
        draw();
        var name = host.querySelector('#contactForm [name="name"]');
        if (name) name.focus();
      } else if (b.dataset.action === "delete") {
        var record = records.find(function (x) {
          return String(x.id) === String(b.dataset.id);
        });
        if (record && confirm("¿Eliminar el contacto “" + record.name + "”?")) removeRecord(record);
      }
    }
    async function handleSubmit(e) {
      if (e.target.id !== "contactForm") return;
      e.preventDefault();
      if (!client || !client.auth) {
        setNotice("Inicia sesión para guardar contactos.", true);
        return;
      }
      var fd = new FormData(e.target),
        data = {
          name: String(fd.get("name") || "").trim(),
          email: String(fd.get("email") || "").trim(),
          phone: String(fd.get("phone") || "").trim(),
          entity_type: String(fd.get("entity_type") || "persona"),
          company_name: String(fd.get("company_name") || "").trim(),
          relationship: String(fd.get("relationship") || "otro"),
          notes: String(fd.get("notes") || "").trim(),
        };
      if (!data.name) return;
      var id = editingId,
        button = e.target.querySelector('button[type="submit"]');
      if (button.disabled) return;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      try {
        var r = id
          ? await client.from("hub_contacts").update(data).eq("id", id)
          : await client.from("hub_contacts").insert(data);
        if (r.error) throw r.error;
        formOpen = false;
        editingId = null;
        await load();
        if (!noticeError) {
          notice = id ? "Contacto actualizado." : "Contacto guardado.";
          draw();
        }
      } catch (error) {
        notice = error.message || "No se pudo guardar el contacto.";
        noticeError = true;
        button.disabled = false;
        button.removeAttribute("aria-busy");
        HubUI.notify(
          "No se pudo guardar el contacto. Revisa los datos e inténtalo de nuevo.",
          true,
        );
        draw();
      }
    }
    async function removeRecord(record) {
      try {
        var r = await client.from("hub_contacts").delete().eq("id", record.id);
        if (r.error) throw r.error;
        await load();
        if (!noticeError) {
          notice = "Contacto eliminado.";
          draw();
        }
      } catch (e) {
        setNotice(e.message || "No se pudo eliminar el contacto.", true);
      }
    }
    host = container;
    host.snapshot = () => ({ searchText, filterRelationship });
    client = sb;
    shell();
    return load();
  }
  window.HubContacts = { render: render };
})();
