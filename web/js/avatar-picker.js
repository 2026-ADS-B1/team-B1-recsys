/*
 * The choices of a member card: the 13 avatars and the ready rooms, as radio
 * buttons (01_DESIGN.md §4, §7). Shared by the counter (members.html) and the
 * Edit your card dialog (films.html).
 *
 *   DiscoAvatarPicker.render(container, { selected })          the 13 avatars
 *   DiscoAvatarPicker.renderRooms(container, { selected, mode })  the ready rooms
 *
 * The radios are named "avatar" and "card_style", so the form that holds them
 * reads the choice with querySelector('input[name="…"]:checked').
 *
 * Browser only: window.DiscoAvatarPicker (needs js/rooms.js, js/member.js and
 * js/counter.js).
 */
(function (root) {
  "use strict";

  const Member = root.DiscoMember;
  const Rooms = root.DiscoRooms;
  const Counter = root.DiscoCounter;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function radio(name, value, checked) {
    const input = el("input");
    input.type = "radio";
    input.name = name;
    input.value = value;
    input.checked = checked;
    return input;
  }

  function render(container, options) {
    const selected = Member.cleanAvatar(options && options.selected);
    container.textContent = "";
    Member.AVATARS.forEach((id) => {
      const label = el("label", "avatar-option");
      const input = radio("avatar", id, id === selected);
      input.setAttribute("aria-label", Counter.avatarLabel(id));
      const img = el("img", "avatar-option__img");
      img.src = `img/avatars/${id}.svg`;
      img.alt = "";
      img.width = 52;
      img.height = 52;
      label.append(input, img);
      container.appendChild(label);
    });
  }

  function renderRooms(container, options) {
    const o = options || {};
    const selected = Rooms.resolveRoom(o.selected);
    container.textContent = "";
    Rooms.list().forEach((room) => {
      const label = el("label", "room-option");
      const swatch = el("span", "room-option__swatch");
      swatch.setAttribute("aria-hidden", "true");
      swatch.setAttribute("data-room", room.id);
      swatch.setAttribute("data-mode", o.mode === "light" ? "light" : "dark");
      label.append(radio("card_style", room.id, room.id === selected), swatch, el("span", "room-option__name", room.name));
      container.appendChild(label);
    });
  }

  root.DiscoAvatarPicker = { render, renderRooms };
})(window);
