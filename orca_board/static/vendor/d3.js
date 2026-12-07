// d3 v7 subset for Orca Board, built by dev/d3/build.mjs: not minified, formatted with Prettier.
// d3-array@3.2.5, d3-ease@3.0.2, d3-hierarchy@3.1.3, d3-selection@3.0.1, d3-shape@3.2.1, d3-transition@3.0.2, d3-zoom@3.0.1
// Built with esbuild@0.28.2, prettier@3.10.1.
// Copyright Mike Bostock. ISC License: see LICENSE-d3 beside this file.
var d3 = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if ((from && typeof from === "object") || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, {
            get: () => from[key],
            enumerable:
              !(desc = __getOwnPropDesc(from, key)) || desc.enumerable,
          });
    }
    return to;
  };
  var __toCommonJS = (mod) =>
    __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // entry.js
  var entry_exports = {};
  __export(entry_exports, {
    easeCubicInOut: () => cubicInOut,
    linkHorizontal: () => linkHorizontal,
    min: () => min,
    select: () => select,
    stratify: () => stratify,
    tree: () => tree,
    zoom: () => zoom2,
    zoomIdentity: () => identity2,
  });

  // node_modules/d3-selection/dist/d3-selection.mjs
  var xhtml = "http://www.w3.org/1999/xhtml";
  var namespaces = {
    svg: "http://www.w3.org/2000/svg",
    xhtml,
    xlink: "http://www.w3.org/1999/xlink",
    xml: "http://www.w3.org/XML/1998/namespace",
    xmlns: "http://www.w3.org/2000/xmlns/",
  };
  function namespace(name) {
    var prefix = (name += ""),
      i = prefix.indexOf(":");
    if (i >= 0 && (prefix = name.slice(0, i)) !== "xmlns")
      name = name.slice(i + 1);
    return namespaces.hasOwnProperty(prefix)
      ? { space: namespaces[prefix], local: name }
      : name;
  }
  function creatorInherit(name) {
    return function () {
      var document2 = this.ownerDocument,
        uri = this.namespaceURI;
      return uri === xhtml && document2.documentElement.namespaceURI === xhtml
        ? document2.createElement(name)
        : document2.createElementNS(uri, name);
    };
  }
  function creatorFixed(fullname) {
    return function () {
      return this.ownerDocument.createElementNS(fullname.space, fullname.local);
    };
  }
  function creator(name) {
    var fullname = namespace(name);
    return (fullname.local ? creatorFixed : creatorInherit)(fullname);
  }
  function none() {}
  function selector(selector2) {
    return selector2 == null
      ? none
      : function () {
          return this.querySelector(selector2);
        };
  }
  function selection_select(select2) {
    if (typeof select2 !== "function") select2 = selector(select2);
    for (
      var groups = this._groups,
        m = groups.length,
        subgroups = new Array(m),
        j = 0;
      j < m;
      ++j
    ) {
      for (
        var group = groups[j],
          n = group.length,
          subgroup = (subgroups[j] = new Array(n)),
          node,
          subnode,
          i = 0;
        i < n;
        ++i
      ) {
        if (
          (node = group[i]) &&
          (subnode = select2.call(node, node.__data__, i, group))
        ) {
          if ("__data__" in node) subnode.__data__ = node.__data__;
          subgroup[i] = subnode;
        }
      }
    }
    return new Selection(subgroups, this._parents);
  }
  function array(x2) {
    return x2 == null ? [] : Array.isArray(x2) ? x2 : Array.from(x2);
  }
  function empty() {
    return [];
  }
  function selectorAll(selector2) {
    return selector2 == null
      ? empty
      : function () {
          return this.querySelectorAll(selector2);
        };
  }
  function arrayAll(select2) {
    return function () {
      return array(select2.apply(this, arguments));
    };
  }
  function selection_selectAll(select2) {
    if (typeof select2 === "function") select2 = arrayAll(select2);
    else select2 = selectorAll(select2);
    for (
      var groups = this._groups,
        m = groups.length,
        subgroups = [],
        parents = [],
        j = 0;
      j < m;
      ++j
    ) {
      for (var group = groups[j], n = group.length, node, i = 0; i < n; ++i) {
        if ((node = group[i])) {
          subgroups.push(select2.call(node, node.__data__, i, group));
          parents.push(node);
        }
      }
    }
    return new Selection(subgroups, parents);
  }
  function matcher(selector2) {
    return function () {
      return this.matches(selector2);
    };
  }
  function childMatcher(selector2) {
    return function (node) {
      return node.matches(selector2);
    };
  }
  var find = Array.prototype.find;
  function childFind(match) {
    return function () {
      return find.call(this.children, match);
    };
  }
  function childFirst() {
    return this.firstElementChild;
  }
  function selection_selectChild(match) {
    return this.select(
      match == null
        ? childFirst
        : childFind(typeof match === "function" ? match : childMatcher(match)),
    );
  }
  var filter = Array.prototype.filter;
  function children() {
    return Array.from(this.children);
  }
  function childrenFilter(match) {
    return function () {
      return filter.call(this.children, match);
    };
  }
  function selection_selectChildren(match) {
    return this.selectAll(
      match == null
        ? children
        : childrenFilter(
            typeof match === "function" ? match : childMatcher(match),
          ),
    );
  }
  function selection_filter(match) {
    if (typeof match !== "function") match = matcher(match);
    for (
      var groups = this._groups,
        m = groups.length,
        subgroups = new Array(m),
        j = 0;
      j < m;
      ++j
    ) {
      for (
        var group = groups[j],
          n = group.length,
          subgroup = (subgroups[j] = []),
          node,
          i = 0;
        i < n;
        ++i
      ) {
        if ((node = group[i]) && match.call(node, node.__data__, i, group)) {
          subgroup.push(node);
        }
      }
    }
    return new Selection(subgroups, this._parents);
  }
  function sparse(update) {
    return new Array(update.length);
  }
  function selection_enter() {
    return new Selection(
      this._enter || this._groups.map(sparse),
      this._parents,
    );
  }
  function EnterNode(parent, datum2) {
    this.ownerDocument = parent.ownerDocument;
    this.namespaceURI = parent.namespaceURI;
    this._next = null;
    this._parent = parent;
    this.__data__ = datum2;
  }
  EnterNode.prototype = {
    constructor: EnterNode,
    appendChild: function (child) {
      return this._parent.insertBefore(child, this._next);
    },
    insertBefore: function (child, next) {
      return this._parent.insertBefore(child, next);
    },
    querySelector: function (selector2) {
      return this._parent.querySelector(selector2);
    },
    querySelectorAll: function (selector2) {
      return this._parent.querySelectorAll(selector2);
    },
  };
  function constant(x2) {
    return function () {
      return x2;
    };
  }
  function bindIndex(parent, group, enter, update, exit, data) {
    var i = 0,
      node,
      groupLength = group.length,
      dataLength = data.length;
    for (; i < dataLength; ++i) {
      if ((node = group[i])) {
        node.__data__ = data[i];
        update[i] = node;
      } else {
        enter[i] = new EnterNode(parent, data[i]);
      }
    }
    for (; i < groupLength; ++i) {
      if ((node = group[i])) {
        exit[i] = node;
      }
    }
  }
  function bindKey(parent, group, enter, update, exit, data, key) {
    var i,
      node,
      nodeByKeyValue = /* @__PURE__ */ new Map(),
      groupLength = group.length,
      dataLength = data.length,
      keyValues = new Array(groupLength),
      keyValue;
    for (i = 0; i < groupLength; ++i) {
      if ((node = group[i])) {
        keyValues[i] = keyValue = key.call(node, node.__data__, i, group) + "";
        if (nodeByKeyValue.has(keyValue)) {
          exit[i] = node;
        } else {
          nodeByKeyValue.set(keyValue, node);
        }
      }
    }
    for (i = 0; i < dataLength; ++i) {
      keyValue = key.call(parent, data[i], i, data) + "";
      if ((node = nodeByKeyValue.get(keyValue))) {
        update[i] = node;
        node.__data__ = data[i];
        nodeByKeyValue.delete(keyValue);
      } else {
        enter[i] = new EnterNode(parent, data[i]);
      }
    }
    for (i = 0; i < groupLength; ++i) {
      if ((node = group[i]) && nodeByKeyValue.get(keyValues[i]) === node) {
        exit[i] = node;
      }
    }
  }
  function datum(node) {
    return node.__data__;
  }
  function selection_data(value, key) {
    if (!arguments.length) return Array.from(this, datum);
    var bind = key ? bindKey : bindIndex,
      parents = this._parents,
      groups = this._groups;
    if (typeof value !== "function") value = constant(value);
    for (
      var m = groups.length,
        update = new Array(m),
        enter = new Array(m),
        exit = new Array(m),
        j = 0;
      j < m;
      ++j
    ) {
      var parent = parents[j],
        group = groups[j],
        groupLength = group.length,
        data = arraylike(
          value.call(parent, parent && parent.__data__, j, parents),
        ),
        dataLength = data.length,
        enterGroup = (enter[j] = new Array(dataLength)),
        updateGroup = (update[j] = new Array(dataLength)),
        exitGroup = (exit[j] = new Array(groupLength));
      bind(parent, group, enterGroup, updateGroup, exitGroup, data, key);
      for (var i0 = 0, i1 = 0, previous, next; i0 < dataLength; ++i0) {
        if ((previous = enterGroup[i0])) {
          if (i0 >= i1) i1 = i0 + 1;
          while (!(next = updateGroup[i1]) && ++i1 < dataLength);
          previous._next = next || null;
        }
      }
    }
    update = new Selection(update, parents);
    update._enter = enter;
    update._exit = exit;
    return update;
  }
  function arraylike(data) {
    return typeof data === "object" && "length" in data
      ? data
      : Array.from(data);
  }
  function selection_exit() {
    return new Selection(this._exit || this._groups.map(sparse), this._parents);
  }
  function selection_join(onenter, onupdate, onexit) {
    var enter = this.enter(),
      update = this,
      exit = this.exit();
    if (typeof onenter === "function") {
      enter = onenter(enter);
      if (enter) enter = enter.selection();
    } else {
      enter = enter.append(onenter + "");
    }
    if (onupdate != null) {
      update = onupdate(update);
      if (update) update = update.selection();
    }
    if (onexit == null) exit.remove();
    else onexit(exit);
    return enter && update ? enter.merge(update).order() : update;
  }
  function selection_merge(context) {
    var selection2 = context.selection ? context.selection() : context;
    for (
      var groups0 = this._groups,
        groups1 = selection2._groups,
        m0 = groups0.length,
        m1 = groups1.length,
        m = Math.min(m0, m1),
        merges = new Array(m0),
        j = 0;
      j < m;
      ++j
    ) {
      for (
        var group0 = groups0[j],
          group1 = groups1[j],
          n = group0.length,
          merge = (merges[j] = new Array(n)),
          node,
          i = 0;
        i < n;
        ++i
      ) {
        if ((node = group0[i] || group1[i])) {
          merge[i] = node;
        }
      }
    }
    for (; j < m0; ++j) {
      merges[j] = groups0[j];
    }
    return new Selection(merges, this._parents);
  }
  function selection_order() {
    for (var groups = this._groups, j = -1, m = groups.length; ++j < m;) {
      for (
        var group = groups[j], i = group.length - 1, next = group[i], node;
        --i >= 0;
      ) {
        if ((node = group[i])) {
          if (next && node.compareDocumentPosition(next) ^ 4)
            next.parentNode.insertBefore(node, next);
          next = node;
        }
      }
    }
    return this;
  }
  function selection_sort(compare) {
    if (!compare) compare = ascending;
    function compareNode(a2, b) {
      return a2 && b ? compare(a2.__data__, b.__data__) : !a2 - !b;
    }
    for (
      var groups = this._groups,
        m = groups.length,
        sortgroups = new Array(m),
        j = 0;
      j < m;
      ++j
    ) {
      for (
        var group = groups[j],
          n = group.length,
          sortgroup = (sortgroups[j] = new Array(n)),
          node,
          i = 0;
        i < n;
        ++i
      ) {
        if ((node = group[i])) {
          sortgroup[i] = node;
        }
      }
      sortgroup.sort(compareNode);
    }
    return new Selection(sortgroups, this._parents).order();
  }
  function ascending(a2, b) {
    return a2 < b ? -1 : a2 > b ? 1 : a2 >= b ? 0 : NaN;
  }
  function selection_call() {
    var callback = arguments[0];
    arguments[0] = this;
    callback.apply(null, arguments);
    return this;
  }
  function selection_nodes() {
    return Array.from(this);
  }
  function selection_node() {
    for (var groups = this._groups, j = 0, m = groups.length; j < m; ++j) {
      for (var group = groups[j], i = 0, n = group.length; i < n; ++i) {
        var node = group[i];
        if (node) return node;
      }
    }
    return null;
  }
  function selection_size() {
    let size = 0;
    for (const node of this) ++size;
    return size;
  }
  function selection_empty() {
    return !this.node();
  }
  function selection_each(callback) {
    for (var groups = this._groups, j = 0, m = groups.length; j < m; ++j) {
      for (var group = groups[j], i = 0, n = group.length, node; i < n; ++i) {
        if ((node = group[i])) callback.call(node, node.__data__, i, group);
      }
    }
    return this;
  }
  function attrRemove(name) {
    return function () {
      this.removeAttribute(name);
    };
  }
  function attrRemoveNS(fullname) {
    return function () {
      this.removeAttributeNS(fullname.space, fullname.local);
    };
  }
  function attrConstant(name, value) {
    return function () {
      this.setAttribute(name, value);
    };
  }
  function attrConstantNS(fullname, value) {
    return function () {
      this.setAttributeNS(fullname.space, fullname.local, value);
    };
  }
  function attrFunction(name, value) {
    return function () {
      var v = value.apply(this, arguments);
      if (v == null) this.removeAttribute(name);
      else this.setAttribute(name, v);
    };
  }
  function attrFunctionNS(fullname, value) {
    return function () {
      var v = value.apply(this, arguments);
      if (v == null) this.removeAttributeNS(fullname.space, fullname.local);
      else this.setAttributeNS(fullname.space, fullname.local, v);
    };
  }
  function selection_attr(name, value) {
    var fullname = namespace(name);
    if (arguments.length < 2) {
      var node = this.node();
      return fullname.local
        ? node.getAttributeNS(fullname.space, fullname.local)
        : node.getAttribute(fullname);
    }
    return this.each(
      (value == null
        ? fullname.local
          ? attrRemoveNS
          : attrRemove
        : typeof value === "function"
          ? fullname.local
            ? attrFunctionNS
            : attrFunction
          : fullname.local
            ? attrConstantNS
            : attrConstant)(fullname, value),
    );
  }
  function defaultView(node) {
    return (
      (node.ownerDocument && node.ownerDocument.defaultView) ||
      (node.document && node) ||
      node.defaultView
    );
  }
  function styleRemove(name) {
    return function () {
      this.style.removeProperty(name);
    };
  }
  function styleConstant(name, value, priority) {
    return function () {
      this.style.setProperty(name, value, priority);
    };
  }
  function styleFunction(name, value, priority) {
    return function () {
      var v = value.apply(this, arguments);
      if (v == null) this.style.removeProperty(name);
      else this.style.setProperty(name, v, priority);
    };
  }
  function selection_style(name, value, priority) {
    return arguments.length > 1
      ? this.each(
          (value == null
            ? styleRemove
            : typeof value === "function"
              ? styleFunction
              : styleConstant)(name, value, priority == null ? "" : priority),
        )
      : styleValue(this.node(), name);
  }
  function styleValue(node, name) {
    return (
      node.style.getPropertyValue(name) ||
      defaultView(node).getComputedStyle(node, null).getPropertyValue(name)
    );
  }
  function propertyRemove(name) {
    return function () {
      delete this[name];
    };
  }
  function propertyConstant(name, value) {
    return function () {
      this[name] = value;
    };
  }
  function propertyFunction(name, value) {
    return function () {
      var v = value.apply(this, arguments);
      if (v == null) delete this[name];
      else this[name] = v;
    };
  }
  function selection_property(name, value) {
    return arguments.length > 1
      ? this.each(
          (value == null
            ? propertyRemove
            : typeof value === "function"
              ? propertyFunction
              : propertyConstant)(name, value),
        )
      : this.node()[name];
  }
  function classArray(string2) {
    return string2.trim().split(/^|\s+/);
  }
  function classList(node) {
    return node.classList || new ClassList(node);
  }
  function ClassList(node) {
    this._node = node;
    this._names = classArray(node.getAttribute("class") || "");
  }
  ClassList.prototype = {
    add: function (name) {
      var i = this._names.indexOf(name);
      if (i < 0) {
        this._names.push(name);
        this._node.setAttribute("class", this._names.join(" "));
      }
    },
    remove: function (name) {
      var i = this._names.indexOf(name);
      if (i >= 0) {
        this._names.splice(i, 1);
        this._node.setAttribute("class", this._names.join(" "));
      }
    },
    contains: function (name) {
      return this._names.indexOf(name) >= 0;
    },
  };
  function classedAdd(node, names) {
    var list = classList(node),
      i = -1,
      n = names.length;
    while (++i < n) list.add(names[i]);
  }
  function classedRemove(node, names) {
    var list = classList(node),
      i = -1,
      n = names.length;
    while (++i < n) list.remove(names[i]);
  }
  function classedTrue(names) {
    return function () {
      classedAdd(this, names);
    };
  }
  function classedFalse(names) {
    return function () {
      classedRemove(this, names);
    };
  }
  function classedFunction(names, value) {
    return function () {
      (value.apply(this, arguments) ? classedAdd : classedRemove)(this, names);
    };
  }
  function selection_classed(name, value) {
    var names = classArray(name + "");
    if (arguments.length < 2) {
      var list = classList(this.node()),
        i = -1,
        n = names.length;
      while (++i < n) if (!list.contains(names[i])) return false;
      return true;
    }
    return this.each(
      (typeof value === "function"
        ? classedFunction
        : value
          ? classedTrue
          : classedFalse)(names, value),
    );
  }
  function textRemove() {
    this.textContent = "";
  }
  function textConstant(value) {
    return function () {
      this.textContent = value;
    };
  }
  function textFunction(value) {
    return function () {
      var v = value.apply(this, arguments);
      this.textContent = v == null ? "" : v;
    };
  }
  function selection_text(value) {
    return arguments.length
      ? this.each(
          value == null
            ? textRemove
            : (typeof value === "function" ? textFunction : textConstant)(
                value,
              ),
        )
      : this.node().textContent;
  }
  function htmlRemove() {
    this.innerHTML = "";
  }
  function htmlConstant(value) {
    return function () {
      this.innerHTML = value;
    };
  }
  function htmlFunction(value) {
    return function () {
      var v = value.apply(this, arguments);
      this.innerHTML = v == null ? "" : v;
    };
  }
  function selection_html(value) {
    return arguments.length
      ? this.each(
          value == null
            ? htmlRemove
            : (typeof value === "function" ? htmlFunction : htmlConstant)(
                value,
              ),
        )
      : this.node().innerHTML;
  }
  function raise() {
    if (this.nextSibling) this.parentNode.appendChild(this);
  }
  function selection_raise() {
    return this.each(raise);
  }
  function lower() {
    if (this.previousSibling)
      this.parentNode.insertBefore(this, this.parentNode.firstChild);
  }
  function selection_lower() {
    return this.each(lower);
  }
  function selection_append(name) {
    var create2 = typeof name === "function" ? name : creator(name);
    return this.select(function () {
      return this.appendChild(create2.apply(this, arguments));
    });
  }
  function constantNull() {
    return null;
  }
  function selection_insert(name, before) {
    var create2 = typeof name === "function" ? name : creator(name),
      select2 =
        before == null
          ? constantNull
          : typeof before === "function"
            ? before
            : selector(before);
    return this.select(function () {
      return this.insertBefore(
        create2.apply(this, arguments),
        select2.apply(this, arguments) || null,
      );
    });
  }
  function remove() {
    var parent = this.parentNode;
    if (parent) parent.removeChild(this);
  }
  function selection_remove() {
    return this.each(remove);
  }
  function selection_cloneShallow() {
    var clone = this.cloneNode(false),
      parent = this.parentNode;
    return parent ? parent.insertBefore(clone, this.nextSibling) : clone;
  }
  function selection_cloneDeep() {
    var clone = this.cloneNode(true),
      parent = this.parentNode;
    return parent ? parent.insertBefore(clone, this.nextSibling) : clone;
  }
  function selection_clone(deep) {
    return this.select(deep ? selection_cloneDeep : selection_cloneShallow);
  }
  function selection_datum(value) {
    return arguments.length
      ? this.property("__data__", value)
      : this.node().__data__;
  }
  function contextListener(listener) {
    return function (event) {
      listener.call(this, event, this.__data__);
    };
  }
  function parseTypenames(typenames) {
    return typenames
      .trim()
      .split(/^|\s+/)
      .map(function (t) {
        var name = "",
          i = t.indexOf(".");
        if (i >= 0) ((name = t.slice(i + 1)), (t = t.slice(0, i)));
        return { type: t, name };
      });
  }
  function onRemove(typename) {
    return function () {
      var on = this.__on;
      if (!on) return;
      for (var j = 0, i = -1, m = on.length, o; j < m; ++j) {
        if (
          ((o = on[j]),
          (!typename.type || o.type === typename.type) &&
            o.name === typename.name)
        ) {
          this.removeEventListener(o.type, o.listener, o.options);
        } else {
          on[++i] = o;
        }
      }
      if (++i) on.length = i;
      else delete this.__on;
    };
  }
  function onAdd(typename, value, options) {
    return function () {
      var on = this.__on,
        o,
        listener = contextListener(value);
      if (on)
        for (var j = 0, m = on.length; j < m; ++j) {
          if ((o = on[j]).type === typename.type && o.name === typename.name) {
            this.removeEventListener(o.type, o.listener, o.options);
            this.addEventListener(
              o.type,
              (o.listener = listener),
              (o.options = options),
            );
            o.value = value;
            return;
          }
        }
      this.addEventListener(typename.type, listener, options);
      o = {
        type: typename.type,
        name: typename.name,
        value,
        listener,
        options,
      };
      if (!on) this.__on = [o];
      else on.push(o);
    };
  }
  function selection_on(typename, value, options) {
    var typenames = parseTypenames(typename + ""),
      i,
      n = typenames.length,
      t;
    if (arguments.length < 2) {
      var on = this.node().__on;
      if (on)
        for (var j = 0, m = on.length, o; j < m; ++j) {
          for (i = 0, o = on[j]; i < n; ++i) {
            if ((t = typenames[i]).type === o.type && t.name === o.name) {
              return o.value;
            }
          }
        }
      return;
    }
    on = value ? onAdd : onRemove;
    for (i = 0; i < n; ++i) this.each(on(typenames[i], value, options));
    return this;
  }
  function dispatchEvent(node, type, params) {
    var window2 = defaultView(node),
      event = window2.CustomEvent;
    if (typeof event === "function") {
      event = new event(type, params);
    } else {
      event = window2.document.createEvent("Event");
      if (params)
        (event.initEvent(type, params.bubbles, params.cancelable),
          (event.detail = params.detail));
      else event.initEvent(type, false, false);
    }
    node.dispatchEvent(event);
  }
  function dispatchConstant(type, params) {
    return function () {
      return dispatchEvent(this, type, params);
    };
  }
  function dispatchFunction(type, params) {
    return function () {
      return dispatchEvent(this, type, params.apply(this, arguments));
    };
  }
  function selection_dispatch(type, params) {
    return this.each(
      (typeof params === "function" ? dispatchFunction : dispatchConstant)(
        type,
        params,
      ),
    );
  }
  function* selection_iterator() {
    for (var groups = this._groups, j = 0, m = groups.length; j < m; ++j) {
      for (var group = groups[j], i = 0, n = group.length, node; i < n; ++i) {
        if ((node = group[i])) yield node;
      }
    }
  }
  var root = [null];
  function Selection(groups, parents) {
    this._groups = groups;
    this._parents = parents;
  }
  function selection() {
    return new Selection([[document.documentElement]], root);
  }
  function selection_selection() {
    return this;
  }
  Selection.prototype = selection.prototype = {
    constructor: Selection,
    select: selection_select,
    selectAll: selection_selectAll,
    selectChild: selection_selectChild,
    selectChildren: selection_selectChildren,
    filter: selection_filter,
    data: selection_data,
    enter: selection_enter,
    exit: selection_exit,
    join: selection_join,
    merge: selection_merge,
    selection: selection_selection,
    order: selection_order,
    sort: selection_sort,
    call: selection_call,
    nodes: selection_nodes,
    node: selection_node,
    size: selection_size,
    empty: selection_empty,
    each: selection_each,
    attr: selection_attr,
    style: selection_style,
    property: selection_property,
    classed: selection_classed,
    text: selection_text,
    html: selection_html,
    raise: selection_raise,
    lower: selection_lower,
    append: selection_append,
    insert: selection_insert,
    remove: selection_remove,
    clone: selection_clone,
    datum: selection_datum,
    on: selection_on,
    dispatch: selection_dispatch,
    [Symbol.iterator]: selection_iterator,
  };
  function select(selector2) {
    return typeof selector2 === "string"
      ? new Selection(
          [[document.querySelector(selector2)]],
          [document.documentElement],
        )
      : new Selection([[selector2]], root);
  }
  var nextId = 0;
  function local() {
    return new Local();
  }
  function Local() {
    this._ = "@" + (++nextId).toString(36);
  }
  Local.prototype = local.prototype = {
    constructor: Local,
    get: function (node) {
      var id2 = this._;
      while (!(id2 in node)) if (!(node = node.parentNode)) return;
      return node[id2];
    },
    set: function (node, value) {
      return (node[this._] = value);
    },
    remove: function (node) {
      return this._ in node && delete node[this._];
    },
    toString: function () {
      return this._;
    },
  };
  function sourceEvent(event) {
    let sourceEvent2;
    while ((sourceEvent2 = event.sourceEvent)) event = sourceEvent2;
    return event;
  }
  function pointer(event, node) {
    event = sourceEvent(event);
    if (node === void 0) node = event.currentTarget;
    if (node) {
      var svg = node.ownerSVGElement || node;
      if (svg.createSVGPoint) {
        var point2 = svg.createSVGPoint();
        ((point2.x = event.clientX), (point2.y = event.clientY));
        point2 = point2.matrixTransform(node.getScreenCTM().inverse());
        return [point2.x, point2.y];
      }
      if (node.getBoundingClientRect) {
        var rect = node.getBoundingClientRect();
        return [
          event.clientX - rect.left - node.clientLeft,
          event.clientY - rect.top - node.clientTop,
        ];
      }
    }
    return [event.pageX, event.pageY];
  }

  // node_modules/d3-dispatch/dist/d3-dispatch.mjs
  var noop = { value: () => {} };
  function dispatch() {
    for (var i = 0, n = arguments.length, _ = {}, t; i < n; ++i) {
      if (!(t = arguments[i] + "") || t in _ || /[\s.]/.test(t))
        throw new Error("illegal type: " + t);
      _[t] = [];
    }
    return new Dispatch(_);
  }
  function Dispatch(_) {
    this._ = _;
  }
  function parseTypenames2(typenames, types) {
    return typenames
      .trim()
      .split(/^|\s+/)
      .map(function (t) {
        var name = "",
          i = t.indexOf(".");
        if (i >= 0) ((name = t.slice(i + 1)), (t = t.slice(0, i)));
        if (t && !types.hasOwnProperty(t))
          throw new Error("unknown type: " + t);
        return { type: t, name };
      });
  }
  Dispatch.prototype = dispatch.prototype = {
    constructor: Dispatch,
    on: function (typename, callback) {
      var _ = this._,
        T = parseTypenames2(typename + "", _),
        t,
        i = -1,
        n = T.length;
      if (arguments.length < 2) {
        while (++i < n)
          if ((t = (typename = T[i]).type) && (t = get(_[t], typename.name)))
            return t;
        return;
      }
      if (callback != null && typeof callback !== "function")
        throw new Error("invalid callback: " + callback);
      while (++i < n) {
        if ((t = (typename = T[i]).type))
          _[t] = set(_[t], typename.name, callback);
        else if (callback == null)
          for (t in _) _[t] = set(_[t], typename.name, null);
      }
      return this;
    },
    copy: function () {
      var copy = {},
        _ = this._;
      for (var t in _) copy[t] = _[t].slice();
      return new Dispatch(copy);
    },
    call: function (type, that) {
      if ((n = arguments.length - 2) > 0)
        for (var args = new Array(n), i = 0, n, t; i < n; ++i)
          args[i] = arguments[i + 2];
      if (!this._.hasOwnProperty(type))
        throw new Error("unknown type: " + type);
      for (t = this._[type], i = 0, n = t.length; i < n; ++i)
        t[i].value.apply(that, args);
    },
    apply: function (type, that, args) {
      if (!this._.hasOwnProperty(type))
        throw new Error("unknown type: " + type);
      for (var t = this._[type], i = 0, n = t.length; i < n; ++i)
        t[i].value.apply(that, args);
    },
  };
  function get(type, name) {
    for (var i = 0, n = type.length, c; i < n; ++i) {
      if ((c = type[i]).name === name) {
        return c.value;
      }
    }
  }
  function set(type, name, callback) {
    for (var i = 0, n = type.length; i < n; ++i) {
      if (type[i].name === name) {
        ((type[i] = noop), (type = type.slice(0, i).concat(type.slice(i + 1))));
        break;
      }
    }
    if (callback != null) type.push({ name, value: callback });
    return type;
  }

  // node_modules/d3-timer/dist/d3-timer.mjs
  var frame = 0;
  var timeout$1 = 0;
  var interval$1 = 0;
  var pokeDelay = 1e3;
  var taskHead;
  var taskTail;
  var clockLast = 0;
  var clockNow = 0;
  var clockSkew = 0;
  var clock =
    typeof performance === "object" && performance.now ? performance : Date;
  var setFrame =
    typeof window === "object" && window.requestAnimationFrame
      ? window.requestAnimationFrame.bind(window)
      : function (f) {
          setTimeout(f, 17);
        };
  function now() {
    return (
      clockNow || (setFrame(clearNow), (clockNow = clock.now() + clockSkew))
    );
  }
  function clearNow() {
    clockNow = 0;
  }
  function Timer() {
    this._call = this._time = this._next = null;
  }
  Timer.prototype = timer.prototype = {
    constructor: Timer,
    restart: function (callback, delay, time) {
      if (typeof callback !== "function")
        throw new TypeError("callback is not a function");
      time = (time == null ? now() : +time) + (delay == null ? 0 : +delay);
      if (!this._next && taskTail !== this) {
        if (taskTail) taskTail._next = this;
        else taskHead = this;
        taskTail = this;
      }
      this._call = callback;
      this._time = time;
      sleep();
    },
    stop: function () {
      if (this._call) {
        this._call = null;
        this._time = Infinity;
        sleep();
      }
    },
  };
  function timer(callback, delay, time) {
    var t = new Timer();
    t.restart(callback, delay, time);
    return t;
  }
  function timerFlush() {
    now();
    ++frame;
    var t = taskHead,
      e;
    while (t) {
      if ((e = clockNow - t._time) >= 0) t._call.call(void 0, e);
      t = t._next;
    }
    --frame;
  }
  function wake() {
    clockNow = (clockLast = clock.now()) + clockSkew;
    frame = timeout$1 = 0;
    try {
      timerFlush();
    } finally {
      frame = 0;
      nap();
      clockNow = 0;
    }
  }
  function poke() {
    var now2 = clock.now(),
      delay = now2 - clockLast;
    if (delay > pokeDelay) ((clockSkew -= delay), (clockLast = now2));
  }
  function nap() {
    var t02,
      t12 = taskHead,
      t22,
      time = Infinity;
    while (t12) {
      if (t12._call) {
        if (time > t12._time) time = t12._time;
        ((t02 = t12), (t12 = t12._next));
      } else {
        ((t22 = t12._next), (t12._next = null));
        t12 = t02 ? (t02._next = t22) : (taskHead = t22);
      }
    }
    taskTail = t02;
    sleep(time);
  }
  function sleep(time) {
    if (frame) return;
    if (timeout$1) timeout$1 = clearTimeout(timeout$1);
    var delay = time - clockNow;
    if (delay > 24) {
      if (time < Infinity)
        timeout$1 = setTimeout(
          wake,
          Math.ceil(time - clock.now() - clockSkew) + 1,
        );
      if (interval$1) interval$1 = clearInterval(interval$1);
    } else {
      if (!interval$1)
        ((clockLast = clock.now()),
          (interval$1 = setInterval(poke, pokeDelay)));
      ((frame = 1), setFrame(wake));
    }
  }
  function timeout(callback, delay, time) {
    var t = new Timer();
    delay = delay == null ? 0 : +delay;
    t.restart(
      (elapsed) => {
        t.stop();
        callback(elapsed + delay);
      },
      delay,
      time,
    );
    return t;
  }

  // node_modules/d3-color/dist/d3-color.mjs
  function define(constructor, factory, prototype) {
    constructor.prototype = factory.prototype = prototype;
    prototype.constructor = constructor;
  }
  function extend(parent, definition) {
    var prototype = Object.create(parent.prototype);
    for (var key in definition) prototype[key] = definition[key];
    return prototype;
  }
  function Color() {}
  var darker = 0.7;
  var brighter = 1 / darker;
  var reI = "\\s*([+-]?\\d+)\\s*";
  var reN = "\\s*([+-]?(?:\\d*\\.)?\\d+(?:[eE][+-]?\\d+)?)\\s*";
  var reP = "\\s*([+-]?(?:\\d*\\.)?\\d+(?:[eE][+-]?\\d+)?)%\\s*";
  var reHex = /^#([0-9a-f]{3,8})$/;
  var reRgbInteger = new RegExp(`^rgb\\(${reI},${reI},${reI}\\)$`);
  var reRgbPercent = new RegExp(`^rgb\\(${reP},${reP},${reP}\\)$`);
  var reRgbaInteger = new RegExp(`^rgba\\(${reI},${reI},${reI},${reN}\\)$`);
  var reRgbaPercent = new RegExp(`^rgba\\(${reP},${reP},${reP},${reN}\\)$`);
  var reHslPercent = new RegExp(`^hsl\\(${reN},${reP},${reP}\\)$`);
  var reHslaPercent = new RegExp(`^hsla\\(${reN},${reP},${reP},${reN}\\)$`);
  var named = {
    aliceblue: 15792383,
    antiquewhite: 16444375,
    aqua: 65535,
    aquamarine: 8388564,
    azure: 15794175,
    beige: 16119260,
    bisque: 16770244,
    black: 0,
    blanchedalmond: 16772045,
    blue: 255,
    blueviolet: 9055202,
    brown: 10824234,
    burlywood: 14596231,
    cadetblue: 6266528,
    chartreuse: 8388352,
    chocolate: 13789470,
    coral: 16744272,
    cornflowerblue: 6591981,
    cornsilk: 16775388,
    crimson: 14423100,
    cyan: 65535,
    darkblue: 139,
    darkcyan: 35723,
    darkgoldenrod: 12092939,
    darkgray: 11119017,
    darkgreen: 25600,
    darkgrey: 11119017,
    darkkhaki: 12433259,
    darkmagenta: 9109643,
    darkolivegreen: 5597999,
    darkorange: 16747520,
    darkorchid: 10040012,
    darkred: 9109504,
    darksalmon: 15308410,
    darkseagreen: 9419919,
    darkslateblue: 4734347,
    darkslategray: 3100495,
    darkslategrey: 3100495,
    darkturquoise: 52945,
    darkviolet: 9699539,
    deeppink: 16716947,
    deepskyblue: 49151,
    dimgray: 6908265,
    dimgrey: 6908265,
    dodgerblue: 2003199,
    firebrick: 11674146,
    floralwhite: 16775920,
    forestgreen: 2263842,
    fuchsia: 16711935,
    gainsboro: 14474460,
    ghostwhite: 16316671,
    gold: 16766720,
    goldenrod: 14329120,
    gray: 8421504,
    green: 32768,
    greenyellow: 11403055,
    grey: 8421504,
    honeydew: 15794160,
    hotpink: 16738740,
    indianred: 13458524,
    indigo: 4915330,
    ivory: 16777200,
    khaki: 15787660,
    lavender: 15132410,
    lavenderblush: 16773365,
    lawngreen: 8190976,
    lemonchiffon: 16775885,
    lightblue: 11393254,
    lightcoral: 15761536,
    lightcyan: 14745599,
    lightgoldenrodyellow: 16448210,
    lightgray: 13882323,
    lightgreen: 9498256,
    lightgrey: 13882323,
    lightpink: 16758465,
    lightsalmon: 16752762,
    lightseagreen: 2142890,
    lightskyblue: 8900346,
    lightslategray: 7833753,
    lightslategrey: 7833753,
    lightsteelblue: 11584734,
    lightyellow: 16777184,
    lime: 65280,
    limegreen: 3329330,
    linen: 16445670,
    magenta: 16711935,
    maroon: 8388608,
    mediumaquamarine: 6737322,
    mediumblue: 205,
    mediumorchid: 12211667,
    mediumpurple: 9662683,
    mediumseagreen: 3978097,
    mediumslateblue: 8087790,
    mediumspringgreen: 64154,
    mediumturquoise: 4772300,
    mediumvioletred: 13047173,
    midnightblue: 1644912,
    mintcream: 16121850,
    mistyrose: 16770273,
    moccasin: 16770229,
    navajowhite: 16768685,
    navy: 128,
    oldlace: 16643558,
    olive: 8421376,
    olivedrab: 7048739,
    orange: 16753920,
    orangered: 16729344,
    orchid: 14315734,
    palegoldenrod: 15657130,
    palegreen: 10025880,
    paleturquoise: 11529966,
    palevioletred: 14381203,
    papayawhip: 16773077,
    peachpuff: 16767673,
    peru: 13468991,
    pink: 16761035,
    plum: 14524637,
    powderblue: 11591910,
    purple: 8388736,
    rebeccapurple: 6697881,
    red: 16711680,
    rosybrown: 12357519,
    royalblue: 4286945,
    saddlebrown: 9127187,
    salmon: 16416882,
    sandybrown: 16032864,
    seagreen: 3050327,
    seashell: 16774638,
    sienna: 10506797,
    silver: 12632256,
    skyblue: 8900331,
    slateblue: 6970061,
    slategray: 7372944,
    slategrey: 7372944,
    snow: 16775930,
    springgreen: 65407,
    steelblue: 4620980,
    tan: 13808780,
    teal: 32896,
    thistle: 14204888,
    tomato: 16737095,
    turquoise: 4251856,
    violet: 15631086,
    wheat: 16113331,
    white: 16777215,
    whitesmoke: 16119285,
    yellow: 16776960,
    yellowgreen: 10145074,
  };
  define(Color, color, {
    copy(channels) {
      return Object.assign(new this.constructor(), this, channels);
    },
    displayable() {
      return this.rgb().displayable();
    },
    hex: color_formatHex,
    // Deprecated! Use color.formatHex.
    formatHex: color_formatHex,
    formatHex8: color_formatHex8,
    formatHsl: color_formatHsl,
    formatRgb: color_formatRgb,
    toString: color_formatRgb,
  });
  function color_formatHex() {
    return this.rgb().formatHex();
  }
  function color_formatHex8() {
    return this.rgb().formatHex8();
  }
  function color_formatHsl() {
    return hslConvert(this).formatHsl();
  }
  function color_formatRgb() {
    return this.rgb().formatRgb();
  }
  function color(format) {
    var m, l;
    format = (format + "").trim().toLowerCase();
    return (m = reHex.exec(format))
      ? ((l = m[1].length),
        (m = parseInt(m[1], 16)),
        l === 6
          ? rgbn(m)
          : l === 3
            ? new Rgb(
                ((m >> 8) & 15) | ((m >> 4) & 240),
                ((m >> 4) & 15) | (m & 240),
                ((m & 15) << 4) | (m & 15),
                1,
              )
            : l === 8
              ? rgba(
                  (m >> 24) & 255,
                  (m >> 16) & 255,
                  (m >> 8) & 255,
                  (m & 255) / 255,
                )
              : l === 4
                ? rgba(
                    ((m >> 12) & 15) | ((m >> 8) & 240),
                    ((m >> 8) & 15) | ((m >> 4) & 240),
                    ((m >> 4) & 15) | (m & 240),
                    (((m & 15) << 4) | (m & 15)) / 255,
                  )
                : null)
      : (m = reRgbInteger.exec(format))
        ? new Rgb(m[1], m[2], m[3], 1)
        : (m = reRgbPercent.exec(format))
          ? new Rgb(
              (m[1] * 255) / 100,
              (m[2] * 255) / 100,
              (m[3] * 255) / 100,
              1,
            )
          : (m = reRgbaInteger.exec(format))
            ? rgba(m[1], m[2], m[3], m[4])
            : (m = reRgbaPercent.exec(format))
              ? rgba(
                  (m[1] * 255) / 100,
                  (m[2] * 255) / 100,
                  (m[3] * 255) / 100,
                  m[4],
                )
              : (m = reHslPercent.exec(format))
                ? hsla(m[1], m[2] / 100, m[3] / 100, 1)
                : (m = reHslaPercent.exec(format))
                  ? hsla(m[1], m[2] / 100, m[3] / 100, m[4])
                  : named.hasOwnProperty(format)
                    ? rgbn(named[format])
                    : format === "transparent"
                      ? new Rgb(NaN, NaN, NaN, 0)
                      : null;
  }
  function rgbn(n) {
    return new Rgb((n >> 16) & 255, (n >> 8) & 255, n & 255, 1);
  }
  function rgba(r, g, b, a2) {
    if (a2 <= 0) r = g = b = NaN;
    return new Rgb(r, g, b, a2);
  }
  function rgbConvert(o) {
    if (!(o instanceof Color)) o = color(o);
    if (!o) return new Rgb();
    o = o.rgb();
    return new Rgb(o.r, o.g, o.b, o.opacity);
  }
  function rgb(r, g, b, opacity) {
    return arguments.length === 1
      ? rgbConvert(r)
      : new Rgb(r, g, b, opacity == null ? 1 : opacity);
  }
  function Rgb(r, g, b, opacity) {
    this.r = +r;
    this.g = +g;
    this.b = +b;
    this.opacity = +opacity;
  }
  define(
    Rgb,
    rgb,
    extend(Color, {
      brighter(k2) {
        k2 = k2 == null ? brighter : Math.pow(brighter, k2);
        return new Rgb(this.r * k2, this.g * k2, this.b * k2, this.opacity);
      },
      darker(k2) {
        k2 = k2 == null ? darker : Math.pow(darker, k2);
        return new Rgb(this.r * k2, this.g * k2, this.b * k2, this.opacity);
      },
      rgb() {
        return this;
      },
      clamp() {
        return new Rgb(
          clampi(this.r),
          clampi(this.g),
          clampi(this.b),
          clampa(this.opacity),
        );
      },
      displayable() {
        return (
          -0.5 <= this.r &&
          this.r < 255.5 &&
          -0.5 <= this.g &&
          this.g < 255.5 &&
          -0.5 <= this.b &&
          this.b < 255.5 &&
          0 <= this.opacity &&
          this.opacity <= 1
        );
      },
      hex: rgb_formatHex,
      // Deprecated! Use color.formatHex.
      formatHex: rgb_formatHex,
      formatHex8: rgb_formatHex8,
      formatRgb: rgb_formatRgb,
      toString: rgb_formatRgb,
    }),
  );
  function rgb_formatHex() {
    return `#${hex(this.r)}${hex(this.g)}${hex(this.b)}`;
  }
  function rgb_formatHex8() {
    return `#${hex(this.r)}${hex(this.g)}${hex(this.b)}${hex((isNaN(this.opacity) ? 1 : this.opacity) * 255)}`;
  }
  function rgb_formatRgb() {
    const a2 = clampa(this.opacity);
    return `${a2 === 1 ? "rgb(" : "rgba("}${clampi(this.r)}, ${clampi(this.g)}, ${clampi(this.b)}${a2 === 1 ? ")" : `, ${a2})`}`;
  }
  function clampa(opacity) {
    return isNaN(opacity) ? 1 : Math.max(0, Math.min(1, opacity));
  }
  function clampi(value) {
    return Math.max(0, Math.min(255, Math.round(value) || 0));
  }
  function hex(value) {
    value = clampi(value);
    return (value < 16 ? "0" : "") + value.toString(16);
  }
  function hsla(h, s2, l, a2) {
    if (a2 <= 0) h = s2 = l = NaN;
    else if (l <= 0 || l >= 1) h = s2 = NaN;
    else if (s2 <= 0) h = NaN;
    return new Hsl(h, s2, l, a2);
  }
  function hslConvert(o) {
    if (o instanceof Hsl) return new Hsl(o.h, o.s, o.l, o.opacity);
    if (!(o instanceof Color)) o = color(o);
    if (!o) return new Hsl();
    if (o instanceof Hsl) return o;
    o = o.rgb();
    var r = o.r / 255,
      g = o.g / 255,
      b = o.b / 255,
      min2 = Math.min(r, g, b),
      max = Math.max(r, g, b),
      h = NaN,
      s2 = max - min2,
      l = (max + min2) / 2;
    if (s2) {
      if (r === max) h = (g - b) / s2 + (g < b) * 6;
      else if (g === max) h = (b - r) / s2 + 2;
      else h = (r - g) / s2 + 4;
      s2 /= l < 0.5 ? max + min2 : 2 - max - min2;
      h *= 60;
    } else {
      s2 = l > 0 && l < 1 ? 0 : h;
    }
    return new Hsl(h, s2, l, o.opacity);
  }
  function hsl(h, s2, l, opacity) {
    return arguments.length === 1
      ? hslConvert(h)
      : new Hsl(h, s2, l, opacity == null ? 1 : opacity);
  }
  function Hsl(h, s2, l, opacity) {
    this.h = +h;
    this.s = +s2;
    this.l = +l;
    this.opacity = +opacity;
  }
  define(
    Hsl,
    hsl,
    extend(Color, {
      brighter(k2) {
        k2 = k2 == null ? brighter : Math.pow(brighter, k2);
        return new Hsl(this.h, this.s, this.l * k2, this.opacity);
      },
      darker(k2) {
        k2 = k2 == null ? darker : Math.pow(darker, k2);
        return new Hsl(this.h, this.s, this.l * k2, this.opacity);
      },
      rgb() {
        var h = (this.h % 360) + (this.h < 0) * 360,
          s2 = isNaN(h) || isNaN(this.s) ? 0 : this.s,
          l = this.l,
          m2 = l + (l < 0.5 ? l : 1 - l) * s2,
          m1 = 2 * l - m2;
        return new Rgb(
          hsl2rgb(h >= 240 ? h - 240 : h + 120, m1, m2),
          hsl2rgb(h, m1, m2),
          hsl2rgb(h < 120 ? h + 240 : h - 120, m1, m2),
          this.opacity,
        );
      },
      clamp() {
        return new Hsl(
          clamph(this.h),
          clampt(this.s),
          clampt(this.l),
          clampa(this.opacity),
        );
      },
      displayable() {
        return (
          ((0 <= this.s && this.s <= 1) || isNaN(this.s)) &&
          0 <= this.l &&
          this.l <= 1 &&
          0 <= this.opacity &&
          this.opacity <= 1
        );
      },
      formatHsl() {
        const a2 = clampa(this.opacity);
        return `${a2 === 1 ? "hsl(" : "hsla("}${clamph(this.h)}, ${clampt(this.s) * 100}%, ${clampt(this.l) * 100}%${a2 === 1 ? ")" : `, ${a2})`}`;
      },
    }),
  );
  function clamph(value) {
    value = (value || 0) % 360;
    return value < 0 ? value + 360 : value;
  }
  function clampt(value) {
    return Math.max(0, Math.min(1, value || 0));
  }
  function hsl2rgb(h, m1, m2) {
    return (
      (h < 60
        ? m1 + ((m2 - m1) * h) / 60
        : h < 180
          ? m2
          : h < 240
            ? m1 + ((m2 - m1) * (240 - h)) / 60
            : m1) * 255
    );
  }
  var radians = Math.PI / 180;
  var degrees = 180 / Math.PI;
  var K = 18;
  var Xn = 0.96422;
  var Yn = 1;
  var Zn = 0.82521;
  var t0 = 4 / 29;
  var t1 = 6 / 29;
  var t2 = 3 * t1 * t1;
  var t3 = t1 * t1 * t1;
  function labConvert(o) {
    if (o instanceof Lab) return new Lab(o.l, o.a, o.b, o.opacity);
    if (o instanceof Hcl) return hcl2lab(o);
    if (!(o instanceof Rgb)) o = rgbConvert(o);
    var r = rgb2lrgb(o.r),
      g = rgb2lrgb(o.g),
      b = rgb2lrgb(o.b),
      y2 = xyz2lab((0.2225045 * r + 0.7168786 * g + 0.0606169 * b) / Yn),
      x2,
      z;
    if (r === g && g === b) x2 = z = y2;
    else {
      x2 = xyz2lab((0.4360747 * r + 0.3850649 * g + 0.1430804 * b) / Xn);
      z = xyz2lab((0.0139322 * r + 0.0971045 * g + 0.7141733 * b) / Zn);
    }
    return new Lab(116 * y2 - 16, 500 * (x2 - y2), 200 * (y2 - z), o.opacity);
  }
  function lab(l, a2, b, opacity) {
    return arguments.length === 1
      ? labConvert(l)
      : new Lab(l, a2, b, opacity == null ? 1 : opacity);
  }
  function Lab(l, a2, b, opacity) {
    this.l = +l;
    this.a = +a2;
    this.b = +b;
    this.opacity = +opacity;
  }
  define(
    Lab,
    lab,
    extend(Color, {
      brighter(k2) {
        return new Lab(
          this.l + K * (k2 == null ? 1 : k2),
          this.a,
          this.b,
          this.opacity,
        );
      },
      darker(k2) {
        return new Lab(
          this.l - K * (k2 == null ? 1 : k2),
          this.a,
          this.b,
          this.opacity,
        );
      },
      rgb() {
        var y2 = (this.l + 16) / 116,
          x2 = isNaN(this.a) ? y2 : y2 + this.a / 500,
          z = isNaN(this.b) ? y2 : y2 - this.b / 200;
        x2 = Xn * lab2xyz(x2);
        y2 = Yn * lab2xyz(y2);
        z = Zn * lab2xyz(z);
        return new Rgb(
          lrgb2rgb(3.1338561 * x2 - 1.6168667 * y2 - 0.4906146 * z),
          lrgb2rgb(-0.9787684 * x2 + 1.9161415 * y2 + 0.033454 * z),
          lrgb2rgb(0.0719453 * x2 - 0.2289914 * y2 + 1.4052427 * z),
          this.opacity,
        );
      },
    }),
  );
  function xyz2lab(t) {
    return t > t3 ? Math.pow(t, 1 / 3) : t / t2 + t0;
  }
  function lab2xyz(t) {
    return t > t1 ? t * t * t : t2 * (t - t0);
  }
  function lrgb2rgb(x2) {
    return (
      255 *
      (x2 <= 31308e-7 ? 12.92 * x2 : 1.055 * Math.pow(x2, 1 / 2.4) - 0.055)
    );
  }
  function rgb2lrgb(x2) {
    return (x2 /= 255) <= 0.04045
      ? x2 / 12.92
      : Math.pow((x2 + 0.055) / 1.055, 2.4);
  }
  function hclConvert(o) {
    if (o instanceof Hcl) return new Hcl(o.h, o.c, o.l, o.opacity);
    if (!(o instanceof Lab)) o = labConvert(o);
    if (o.a === 0 && o.b === 0)
      return new Hcl(NaN, 0 < o.l && o.l < 100 ? 0 : NaN, o.l, o.opacity);
    var h = Math.atan2(o.b, o.a) * degrees;
    return new Hcl(
      h < 0 ? h + 360 : h,
      Math.sqrt(o.a * o.a + o.b * o.b),
      o.l,
      o.opacity,
    );
  }
  function hcl(h, c, l, opacity) {
    return arguments.length === 1
      ? hclConvert(h)
      : new Hcl(h, c, l, opacity == null ? 1 : opacity);
  }
  function Hcl(h, c, l, opacity) {
    this.h = +h;
    this.c = +c;
    this.l = +l;
    this.opacity = +opacity;
  }
  function hcl2lab(o) {
    if (isNaN(o.h)) return new Lab(o.l, 0, 0, o.opacity);
    var h = o.h * radians;
    return new Lab(o.l, Math.cos(h) * o.c, Math.sin(h) * o.c, o.opacity);
  }
  define(
    Hcl,
    hcl,
    extend(Color, {
      brighter(k2) {
        return new Hcl(
          this.h,
          this.c,
          this.l + K * (k2 == null ? 1 : k2),
          this.opacity,
        );
      },
      darker(k2) {
        return new Hcl(
          this.h,
          this.c,
          this.l - K * (k2 == null ? 1 : k2),
          this.opacity,
        );
      },
      rgb() {
        return hcl2lab(this).rgb();
      },
    }),
  );
  var A = -0.14861;
  var B = 1.78277;
  var C = -0.29227;
  var D = -0.90649;
  var E = 1.97294;
  var ED = E * D;
  var EB = E * B;
  var BC_DA = B * C - D * A;
  function cubehelixConvert(o) {
    if (o instanceof Cubehelix) return new Cubehelix(o.h, o.s, o.l, o.opacity);
    if (!(o instanceof Rgb)) o = rgbConvert(o);
    var r = o.r / 255,
      g = o.g / 255,
      b = o.b / 255,
      l = (BC_DA * b + ED * r - EB * g) / (BC_DA + ED - EB),
      bl = b - l,
      k2 = (E * (g - l) - C * bl) / D,
      s2 = Math.sqrt(k2 * k2 + bl * bl) / (E * l * (1 - l)),
      h = s2 ? Math.atan2(k2, bl) * degrees - 120 : NaN;
    return new Cubehelix(h < 0 ? h + 360 : h, s2, l, o.opacity);
  }
  function cubehelix(h, s2, l, opacity) {
    return arguments.length === 1
      ? cubehelixConvert(h)
      : new Cubehelix(h, s2, l, opacity == null ? 1 : opacity);
  }
  function Cubehelix(h, s2, l, opacity) {
    this.h = +h;
    this.s = +s2;
    this.l = +l;
    this.opacity = +opacity;
  }
  define(
    Cubehelix,
    cubehelix,
    extend(Color, {
      brighter(k2) {
        k2 = k2 == null ? brighter : Math.pow(brighter, k2);
        return new Cubehelix(this.h, this.s, this.l * k2, this.opacity);
      },
      darker(k2) {
        k2 = k2 == null ? darker : Math.pow(darker, k2);
        return new Cubehelix(this.h, this.s, this.l * k2, this.opacity);
      },
      rgb() {
        var h = isNaN(this.h) ? 0 : (this.h + 120) * radians,
          l = +this.l,
          a2 = isNaN(this.s) ? 0 : this.s * l * (1 - l),
          cosh2 = Math.cos(h),
          sinh2 = Math.sin(h);
        return new Rgb(
          255 * (l + a2 * (A * cosh2 + B * sinh2)),
          255 * (l + a2 * (C * cosh2 + D * sinh2)),
          255 * (l + a2 * (E * cosh2)),
          this.opacity,
        );
      },
    }),
  );

  // node_modules/d3-interpolate/dist/d3-interpolate.mjs
  function basis(t12, v0, v1, v2, v3) {
    var t22 = t12 * t12,
      t32 = t22 * t12;
    return (
      ((1 - 3 * t12 + 3 * t22 - t32) * v0 +
        (4 - 6 * t22 + 3 * t32) * v1 +
        (1 + 3 * t12 + 3 * t22 - 3 * t32) * v2 +
        t32 * v3) /
      6
    );
  }
  function basis$1(values) {
    var n = values.length - 1;
    return function (t) {
      var i = t <= 0 ? (t = 0) : t >= 1 ? ((t = 1), n - 1) : Math.floor(t * n),
        v1 = values[i],
        v2 = values[i + 1],
        v0 = i > 0 ? values[i - 1] : 2 * v1 - v2,
        v3 = i < n - 1 ? values[i + 2] : 2 * v2 - v1;
      return basis((t - i / n) * n, v0, v1, v2, v3);
    };
  }
  function basisClosed(values) {
    var n = values.length;
    return function (t) {
      var i = Math.floor(((t %= 1) < 0 ? ++t : t) * n),
        v0 = values[(i + n - 1) % n],
        v1 = values[i % n],
        v2 = values[(i + 1) % n],
        v3 = values[(i + 2) % n];
      return basis((t - i / n) * n, v0, v1, v2, v3);
    };
  }
  var constant2 = (x2) => () => x2;
  function linear(a2, d) {
    return function (t) {
      return a2 + t * d;
    };
  }
  function exponential(a2, b, y2) {
    return (
      (a2 = Math.pow(a2, y2)),
      (b = Math.pow(b, y2) - a2),
      (y2 = 1 / y2),
      function (t) {
        return Math.pow(a2 + t * b, y2);
      }
    );
  }
  function hue$1(a2, b) {
    var d = b - a2;
    return d
      ? linear(a2, d > 180 || d < -180 ? d - 360 * Math.round(d / 360) : d)
      : constant2(isNaN(a2) ? b : a2);
  }
  function gamma(y2) {
    return (y2 = +y2) === 1
      ? nogamma
      : function (a2, b) {
          return b - a2
            ? exponential(a2, b, y2)
            : constant2(isNaN(a2) ? b : a2);
        };
  }
  function nogamma(a2, b) {
    var d = b - a2;
    return d ? linear(a2, d) : constant2(isNaN(a2) ? b : a2);
  }
  var rgb2 = (function rgbGamma(y2) {
    var color2 = gamma(y2);
    function rgb3(start2, end) {
      var r = color2((start2 = rgb(start2)).r, (end = rgb(end)).r),
        g = color2(start2.g, end.g),
        b = color2(start2.b, end.b),
        opacity = nogamma(start2.opacity, end.opacity);
      return function (t) {
        start2.r = r(t);
        start2.g = g(t);
        start2.b = b(t);
        start2.opacity = opacity(t);
        return start2 + "";
      };
    }
    rgb3.gamma = rgbGamma;
    return rgb3;
  })(1);
  function rgbSpline(spline) {
    return function (colors) {
      var n = colors.length,
        r = new Array(n),
        g = new Array(n),
        b = new Array(n),
        i,
        color2;
      for (i = 0; i < n; ++i) {
        color2 = rgb(colors[i]);
        r[i] = color2.r || 0;
        g[i] = color2.g || 0;
        b[i] = color2.b || 0;
      }
      r = spline(r);
      g = spline(g);
      b = spline(b);
      color2.opacity = 1;
      return function (t) {
        color2.r = r(t);
        color2.g = g(t);
        color2.b = b(t);
        return color2 + "";
      };
    };
  }
  var rgbBasis = rgbSpline(basis$1);
  var rgbBasisClosed = rgbSpline(basisClosed);
  function number(a2, b) {
    return (
      (a2 = +a2),
      (b = +b),
      function (t) {
        return a2 * (1 - t) + b * t;
      }
    );
  }
  var reA = /[-+]?(?:\d+\.?\d*|\.?\d+)(?:[eE][-+]?\d+)?/g;
  var reB = new RegExp(reA.source, "g");
  function zero(b) {
    return function () {
      return b;
    };
  }
  function one(b) {
    return function (t) {
      return b(t) + "";
    };
  }
  function string(a2, b) {
    var bi = (reA.lastIndex = reB.lastIndex = 0),
      am,
      bm,
      bs,
      i = -1,
      s2 = [],
      q = [];
    ((a2 = a2 + ""), (b = b + ""));
    while ((am = reA.exec(a2)) && (bm = reB.exec(b))) {
      if ((bs = bm.index) > bi) {
        bs = b.slice(bi, bs);
        if (s2[i]) s2[i] += bs;
        else s2[++i] = bs;
      }
      if ((am = am[0]) === (bm = bm[0])) {
        if (s2[i]) s2[i] += bm;
        else s2[++i] = bm;
      } else {
        s2[++i] = null;
        q.push({ i, x: number(am, bm) });
      }
      bi = reB.lastIndex;
    }
    if (bi < b.length) {
      bs = b.slice(bi);
      if (s2[i]) s2[i] += bs;
      else s2[++i] = bs;
    }
    return s2.length < 2
      ? q[0]
        ? one(q[0].x)
        : zero(b)
      : ((b = q.length),
        function (t) {
          for (var i2 = 0, o; i2 < b; ++i2) s2[(o = q[i2]).i] = o.x(t);
          return s2.join("");
        });
  }
  var degrees2 = 180 / Math.PI;
  var identity = {
    translateX: 0,
    translateY: 0,
    rotate: 0,
    skewX: 0,
    scaleX: 1,
    scaleY: 1,
  };
  function decompose(a2, b, c, d, e, f) {
    var scaleX, scaleY, skewX;
    if ((scaleX = Math.sqrt(a2 * a2 + b * b))) ((a2 /= scaleX), (b /= scaleX));
    if ((skewX = a2 * c + b * d)) ((c -= a2 * skewX), (d -= b * skewX));
    if ((scaleY = Math.sqrt(c * c + d * d)))
      ((c /= scaleY), (d /= scaleY), (skewX /= scaleY));
    if (a2 * d < b * c)
      ((a2 = -a2), (b = -b), (skewX = -skewX), (scaleX = -scaleX));
    return {
      translateX: e,
      translateY: f,
      rotate: Math.atan2(b, a2) * degrees2,
      skewX: Math.atan(skewX) * degrees2,
      scaleX,
      scaleY,
    };
  }
  var svgNode;
  function parseCss(value) {
    const m = new (
      typeof DOMMatrix === "function" ? DOMMatrix : WebKitCSSMatrix
    )(value + "");
    return m.isIdentity ? identity : decompose(m.a, m.b, m.c, m.d, m.e, m.f);
  }
  function parseSvg(value) {
    if (value == null) return identity;
    if (!svgNode)
      svgNode = document.createElementNS("http://www.w3.org/2000/svg", "g");
    svgNode.setAttribute("transform", value);
    if (!(value = svgNode.transform.baseVal.consolidate())) return identity;
    value = value.matrix;
    return decompose(value.a, value.b, value.c, value.d, value.e, value.f);
  }
  function interpolateTransform(parse, pxComma, pxParen, degParen) {
    function pop(s2) {
      return s2.length ? s2.pop() + " " : "";
    }
    function translate(xa, ya, xb, yb, s2, q) {
      if (xa !== xb || ya !== yb) {
        var i = s2.push("translate(", null, pxComma, null, pxParen);
        q.push(
          { i: i - 4, x: number(xa, xb) },
          { i: i - 2, x: number(ya, yb) },
        );
      } else if (xb || yb) {
        s2.push("translate(" + xb + pxComma + yb + pxParen);
      }
    }
    function rotate(a2, b, s2, q) {
      if (a2 !== b) {
        if (a2 - b > 180) b += 360;
        else if (b - a2 > 180) a2 += 360;
        q.push({
          i: s2.push(pop(s2) + "rotate(", null, degParen) - 2,
          x: number(a2, b),
        });
      } else if (b) {
        s2.push(pop(s2) + "rotate(" + b + degParen);
      }
    }
    function skewX(a2, b, s2, q) {
      if (a2 !== b) {
        q.push({
          i: s2.push(pop(s2) + "skewX(", null, degParen) - 2,
          x: number(a2, b),
        });
      } else if (b) {
        s2.push(pop(s2) + "skewX(" + b + degParen);
      }
    }
    function scale(xa, ya, xb, yb, s2, q) {
      if (xa !== xb || ya !== yb) {
        var i = s2.push(pop(s2) + "scale(", null, ",", null, ")");
        q.push(
          { i: i - 4, x: number(xa, xb) },
          { i: i - 2, x: number(ya, yb) },
        );
      } else if (xb !== 1 || yb !== 1) {
        s2.push(pop(s2) + "scale(" + xb + "," + yb + ")");
      }
    }
    return function (a2, b) {
      var s2 = [],
        q = [];
      ((a2 = parse(a2)), (b = parse(b)));
      translate(
        a2.translateX,
        a2.translateY,
        b.translateX,
        b.translateY,
        s2,
        q,
      );
      rotate(a2.rotate, b.rotate, s2, q);
      skewX(a2.skewX, b.skewX, s2, q);
      scale(a2.scaleX, a2.scaleY, b.scaleX, b.scaleY, s2, q);
      a2 = b = null;
      return function (t) {
        var i = -1,
          n = q.length,
          o;
        while (++i < n) s2[(o = q[i]).i] = o.x(t);
        return s2.join("");
      };
    };
  }
  var interpolateTransformCss = interpolateTransform(
    parseCss,
    "px, ",
    "px)",
    "deg)",
  );
  var interpolateTransformSvg = interpolateTransform(parseSvg, ", ", ")", ")");
  var epsilon2 = 1e-12;
  function cosh(x2) {
    return ((x2 = Math.exp(x2)) + 1 / x2) / 2;
  }
  function sinh(x2) {
    return ((x2 = Math.exp(x2)) - 1 / x2) / 2;
  }
  function tanh(x2) {
    return ((x2 = Math.exp(2 * x2)) - 1) / (x2 + 1);
  }
  var zoom = (function zoomRho(rho, rho2, rho4) {
    function zoom3(p0, p1) {
      var ux0 = p0[0],
        uy0 = p0[1],
        w0 = p0[2],
        ux1 = p1[0],
        uy1 = p1[1],
        w1 = p1[2],
        dx = ux1 - ux0,
        dy = uy1 - uy0,
        d2 = dx * dx + dy * dy,
        i,
        S;
      if (d2 < epsilon2) {
        S = Math.log(w1 / w0) / rho;
        i = function (t) {
          return [ux0 + t * dx, uy0 + t * dy, w0 * Math.exp(rho * t * S)];
        };
      } else {
        var d1 = Math.sqrt(d2),
          b02 = (w1 * w1 - w0 * w0 + rho4 * d2) / (2 * w0 * rho2 * d1),
          b12 = (w1 * w1 - w0 * w0 - rho4 * d2) / (2 * w1 * rho2 * d1),
          r0 = Math.log(Math.sqrt(b02 * b02 + 1) - b02),
          r1 = Math.log(Math.sqrt(b12 * b12 + 1) - b12);
        S = (r1 - r0) / rho;
        i = function (t) {
          var s2 = t * S,
            coshr0 = cosh(r0),
            u = (w0 / (rho2 * d1)) * (coshr0 * tanh(rho * s2 + r0) - sinh(r0));
          return [
            ux0 + u * dx,
            uy0 + u * dy,
            (w0 * coshr0) / cosh(rho * s2 + r0),
          ];
        };
      }
      i.duration = (Math.abs(S) * 1e3 * rho) / Math.SQRT2;
      return i;
    }
    zoom3.rho = function (_) {
      var _1 = Math.max(1e-3, +_),
        _2 = _1 * _1,
        _4 = _2 * _2;
      return zoomRho(_1, _2, _4);
    };
    return zoom3;
  })(Math.SQRT2, 2, 4);
  function hsl2(hue) {
    return function (start2, end) {
      var h = hue((start2 = hsl(start2)).h, (end = hsl(end)).h),
        s2 = nogamma(start2.s, end.s),
        l = nogamma(start2.l, end.l),
        opacity = nogamma(start2.opacity, end.opacity);
      return function (t) {
        start2.h = h(t);
        start2.s = s2(t);
        start2.l = l(t);
        start2.opacity = opacity(t);
        return start2 + "";
      };
    };
  }
  var hsl_default = hsl2(hue$1);
  var hslLong = hsl2(nogamma);
  function hcl2(hue) {
    return function (start2, end) {
      var h = hue((start2 = hcl(start2)).h, (end = hcl(end)).h),
        c = nogamma(start2.c, end.c),
        l = nogamma(start2.l, end.l),
        opacity = nogamma(start2.opacity, end.opacity);
      return function (t) {
        start2.h = h(t);
        start2.c = c(t);
        start2.l = l(t);
        start2.opacity = opacity(t);
        return start2 + "";
      };
    };
  }
  var hcl_default = hcl2(hue$1);
  var hclLong = hcl2(nogamma);
  function cubehelix2(hue) {
    return (function cubehelixGamma(y2) {
      y2 = +y2;
      function cubehelix3(start2, end) {
        var h = hue((start2 = cubehelix(start2)).h, (end = cubehelix(end)).h),
          s2 = nogamma(start2.s, end.s),
          l = nogamma(start2.l, end.l),
          opacity = nogamma(start2.opacity, end.opacity);
        return function (t) {
          start2.h = h(t);
          start2.s = s2(t);
          start2.l = l(Math.pow(t, y2));
          start2.opacity = opacity(t);
          return start2 + "";
        };
      }
      cubehelix3.gamma = cubehelixGamma;
      return cubehelix3;
    })(1);
  }
  var cubehelix_default = cubehelix2(hue$1);
  var cubehelixLong = cubehelix2(nogamma);

  // node_modules/d3-ease/dist/d3-ease.mjs
  function cubicInOut(t) {
    return ((t *= 2) <= 1 ? t * t * t : (t -= 2) * t * t + 2) / 2;
  }
  var exponent = 3;
  var polyIn = (function custom(e) {
    e = +e;
    function polyIn2(t) {
      return Math.pow(t, e);
    }
    polyIn2.exponent = custom;
    return polyIn2;
  })(exponent);
  var polyOut = (function custom2(e) {
    e = +e;
    function polyOut2(t) {
      return 1 - Math.pow(1 - t, e);
    }
    polyOut2.exponent = custom2;
    return polyOut2;
  })(exponent);
  var polyInOut = (function custom3(e) {
    e = +e;
    function polyInOut2(t) {
      return ((t *= 2) <= 1 ? Math.pow(t, e) : 2 - Math.pow(2 - t, e)) / 2;
    }
    polyInOut2.exponent = custom3;
    return polyInOut2;
  })(exponent);
  var pi = Math.PI;
  var halfPi = pi / 2;
  function tpmt(x2) {
    return (Math.pow(2, -10 * x2) - 9765625e-10) * 1.0009775171065494;
  }
  var b1 = 4 / 11;
  var b2 = 6 / 11;
  var b3 = 8 / 11;
  var b4 = 3 / 4;
  var b5 = 9 / 11;
  var b6 = 10 / 11;
  var b7 = 15 / 16;
  var b8 = 21 / 22;
  var b9 = 63 / 64;
  var b0 = 1 / b1 / b1;
  var overshoot = 1.70158;
  var backIn = (function custom4(s2) {
    s2 = +s2;
    function backIn2(t) {
      return (t = +t) * t * (s2 * (t - 1) + t);
    }
    backIn2.overshoot = custom4;
    return backIn2;
  })(overshoot);
  var backOut = (function custom5(s2) {
    s2 = +s2;
    function backOut2(t) {
      return --t * t * ((t + 1) * s2 + t) + 1;
    }
    backOut2.overshoot = custom5;
    return backOut2;
  })(overshoot);
  var backInOut = (function custom6(s2) {
    s2 = +s2;
    function backInOut2(t) {
      return (
        ((t *= 2) < 1
          ? t * t * ((s2 + 1) * t - s2)
          : (t -= 2) * t * ((s2 + 1) * t + s2) + 2) / 2
      );
    }
    backInOut2.overshoot = custom6;
    return backInOut2;
  })(overshoot);
  var tau = 2 * Math.PI;
  var amplitude = 1;
  var period = 0.3;
  var elasticIn = (function custom7(a2, p) {
    var s2 = Math.asin(1 / (a2 = Math.max(1, a2))) * (p /= tau);
    function elasticIn2(t) {
      return a2 * tpmt(-(--t)) * Math.sin((s2 - t) / p);
    }
    elasticIn2.amplitude = function (a3) {
      return custom7(a3, p * tau);
    };
    elasticIn2.period = function (p2) {
      return custom7(a2, p2);
    };
    return elasticIn2;
  })(amplitude, period);
  var elasticOut = (function custom8(a2, p) {
    var s2 = Math.asin(1 / (a2 = Math.max(1, a2))) * (p /= tau);
    function elasticOut2(t) {
      return 1 - a2 * tpmt((t = +t)) * Math.sin((t + s2) / p);
    }
    elasticOut2.amplitude = function (a3) {
      return custom8(a3, p * tau);
    };
    elasticOut2.period = function (p2) {
      return custom8(a2, p2);
    };
    return elasticOut2;
  })(amplitude, period);
  var elasticInOut = (function custom9(a2, p) {
    var s2 = Math.asin(1 / (a2 = Math.max(1, a2))) * (p /= tau);
    function elasticInOut2(t) {
      return (
        ((t = t * 2 - 1) < 0
          ? a2 * tpmt(-t) * Math.sin((s2 - t) / p)
          : 2 - a2 * tpmt(t) * Math.sin((s2 + t) / p)) / 2
      );
    }
    elasticInOut2.amplitude = function (a3) {
      return custom9(a3, p * tau);
    };
    elasticInOut2.period = function (p2) {
      return custom9(a2, p2);
    };
    return elasticInOut2;
  })(amplitude, period);

  // node_modules/d3-transition/dist/d3-transition.mjs
  var emptyOn = dispatch("start", "end", "cancel", "interrupt");
  var emptyTween = [];
  var CREATED = 0;
  var SCHEDULED = 1;
  var STARTING = 2;
  var STARTED = 3;
  var RUNNING = 4;
  var ENDING = 5;
  var ENDED = 6;
  function schedule(node, name, id2, index, group, timing) {
    var schedules = node.__transition;
    if (!schedules) node.__transition = {};
    else if (id2 in schedules) return;
    create(node, id2, {
      name,
      index,
      // For context during callback.
      group,
      // For context during callback.
      on: emptyOn,
      tween: emptyTween,
      time: timing.time,
      delay: timing.delay,
      duration: timing.duration,
      ease: timing.ease,
      timer: null,
      state: CREATED,
    });
  }
  function init(node, id2) {
    var schedule2 = get2(node, id2);
    if (schedule2.state > CREATED)
      throw new Error("too late; already scheduled");
    return schedule2;
  }
  function set2(node, id2) {
    var schedule2 = get2(node, id2);
    if (schedule2.state > STARTED) throw new Error("too late; already running");
    return schedule2;
  }
  function get2(node, id2) {
    var schedule2 = node.__transition;
    if (!schedule2 || !(schedule2 = schedule2[id2]))
      throw new Error("transition not found");
    return schedule2;
  }
  function create(node, id2, self) {
    var schedules = node.__transition,
      tween;
    schedules[id2] = self;
    self.timer = timer(schedule2, 0, self.time);
    function schedule2(elapsed) {
      self.state = SCHEDULED;
      self.timer.restart(start2, self.delay, self.time);
      if (self.delay <= elapsed) start2(elapsed - self.delay);
    }
    function start2(elapsed) {
      var i, j, n, o;
      if (self.state !== SCHEDULED) return stop();
      for (i in schedules) {
        o = schedules[i];
        if (o.name !== self.name) continue;
        if (o.state === STARTED) return timeout(start2);
        if (o.state === RUNNING) {
          o.state = ENDED;
          o.timer.stop();
          o.on.call("interrupt", node, node.__data__, o.index, o.group);
          delete schedules[i];
        } else if (+i < id2) {
          o.state = ENDED;
          o.timer.stop();
          o.on.call("cancel", node, node.__data__, o.index, o.group);
          delete schedules[i];
        }
      }
      timeout(function () {
        if (self.state === STARTED) {
          self.state = RUNNING;
          self.timer.restart(tick, self.delay, self.time);
          tick(elapsed);
        }
      });
      self.state = STARTING;
      self.on.call("start", node, node.__data__, self.index, self.group);
      if (self.state !== STARTING) return;
      self.state = STARTED;
      tween = new Array((n = self.tween.length));
      for (i = 0, j = -1; i < n; ++i) {
        if (
          (o = self.tween[i].value.call(
            node,
            node.__data__,
            self.index,
            self.group,
          ))
        ) {
          tween[++j] = o;
        }
      }
      tween.length = j + 1;
    }
    function tick(elapsed) {
      var t =
          elapsed < self.duration
            ? self.ease.call(null, elapsed / self.duration)
            : (self.timer.restart(stop), (self.state = ENDING), 1),
        i = -1,
        n = tween.length;
      while (++i < n) {
        tween[i].call(node, t);
      }
      if (self.state === ENDING) {
        self.on.call("end", node, node.__data__, self.index, self.group);
        stop();
      }
    }
    function stop() {
      self.state = ENDED;
      self.timer.stop();
      delete schedules[id2];
      for (var i in schedules) return;
      delete node.__transition;
    }
  }
  function interrupt(node, name) {
    var schedules = node.__transition,
      schedule2,
      active,
      empty2 = true,
      i;
    if (!schedules) return;
    name = name == null ? null : name + "";
    for (i in schedules) {
      if ((schedule2 = schedules[i]).name !== name) {
        empty2 = false;
        continue;
      }
      active = schedule2.state > STARTING && schedule2.state < ENDING;
      schedule2.state = ENDED;
      schedule2.timer.stop();
      schedule2.on.call(
        active ? "interrupt" : "cancel",
        node,
        node.__data__,
        schedule2.index,
        schedule2.group,
      );
      delete schedules[i];
    }
    if (empty2) delete node.__transition;
  }
  function selection_interrupt(name) {
    return this.each(function () {
      interrupt(this, name);
    });
  }
  function tweenRemove(id2, name) {
    var tween0, tween1;
    return function () {
      var schedule2 = set2(this, id2),
        tween = schedule2.tween;
      if (tween !== tween0) {
        tween1 = tween0 = tween;
        for (var i = 0, n = tween1.length; i < n; ++i) {
          if (tween1[i].name === name) {
            tween1 = tween1.slice();
            tween1.splice(i, 1);
            break;
          }
        }
      }
      schedule2.tween = tween1;
    };
  }
  function tweenFunction(id2, name, value) {
    var tween0, tween1;
    if (typeof value !== "function") throw new Error();
    return function () {
      var schedule2 = set2(this, id2),
        tween = schedule2.tween;
      if (tween !== tween0) {
        tween1 = (tween0 = tween).slice();
        for (var t = { name, value }, i = 0, n = tween1.length; i < n; ++i) {
          if (tween1[i].name === name) {
            tween1[i] = t;
            break;
          }
        }
        if (i === n) tween1.push(t);
      }
      schedule2.tween = tween1;
    };
  }
  function transition_tween(name, value) {
    var id2 = this._id;
    name += "";
    if (arguments.length < 2) {
      var tween = get2(this.node(), id2).tween;
      for (var i = 0, n = tween.length, t; i < n; ++i) {
        if ((t = tween[i]).name === name) {
          return t.value;
        }
      }
      return null;
    }
    return this.each(
      (value == null ? tweenRemove : tweenFunction)(id2, name, value),
    );
  }
  function tweenValue(transition2, name, value) {
    var id2 = transition2._id;
    transition2.each(function () {
      var schedule2 = set2(this, id2);
      (schedule2.value || (schedule2.value = {}))[name] = value.apply(
        this,
        arguments,
      );
    });
    return function (node) {
      return get2(node, id2).value[name];
    };
  }
  function interpolate(a2, b) {
    var c;
    return (
      typeof b === "number"
        ? number
        : b instanceof color
          ? rgb2
          : (c = color(b))
            ? ((b = c), rgb2)
            : string
    )(a2, b);
  }
  function attrRemove2(name) {
    return function () {
      this.removeAttribute(name);
    };
  }
  function attrRemoveNS2(fullname) {
    return function () {
      this.removeAttributeNS(fullname.space, fullname.local);
    };
  }
  function attrConstant2(name, interpolate2, value1) {
    var string00,
      string1 = value1 + "",
      interpolate0;
    return function () {
      var string0 = this.getAttribute(name);
      return string0 === string1
        ? null
        : string0 === string00
          ? interpolate0
          : (interpolate0 = interpolate2((string00 = string0), value1));
    };
  }
  function attrConstantNS2(fullname, interpolate2, value1) {
    var string00,
      string1 = value1 + "",
      interpolate0;
    return function () {
      var string0 = this.getAttributeNS(fullname.space, fullname.local);
      return string0 === string1
        ? null
        : string0 === string00
          ? interpolate0
          : (interpolate0 = interpolate2((string00 = string0), value1));
    };
  }
  function attrFunction2(name, interpolate2, value) {
    var string00, string10, interpolate0;
    return function () {
      var string0,
        value1 = value(this),
        string1;
      if (value1 == null) return void this.removeAttribute(name);
      string0 = this.getAttribute(name);
      string1 = value1 + "";
      return string0 === string1
        ? null
        : string0 === string00 && string1 === string10
          ? interpolate0
          : ((string10 = string1),
            (interpolate0 = interpolate2((string00 = string0), value1)));
    };
  }
  function attrFunctionNS2(fullname, interpolate2, value) {
    var string00, string10, interpolate0;
    return function () {
      var string0,
        value1 = value(this),
        string1;
      if (value1 == null)
        return void this.removeAttributeNS(fullname.space, fullname.local);
      string0 = this.getAttributeNS(fullname.space, fullname.local);
      string1 = value1 + "";
      return string0 === string1
        ? null
        : string0 === string00 && string1 === string10
          ? interpolate0
          : ((string10 = string1),
            (interpolate0 = interpolate2((string00 = string0), value1)));
    };
  }
  function transition_attr(name, value) {
    var fullname = namespace(name),
      i = fullname === "transform" ? interpolateTransformSvg : interpolate;
    return this.attrTween(
      name,
      typeof value === "function"
        ? (fullname.local ? attrFunctionNS2 : attrFunction2)(
            fullname,
            i,
            tweenValue(this, "attr." + name, value),
          )
        : value == null
          ? (fullname.local ? attrRemoveNS2 : attrRemove2)(fullname)
          : (fullname.local ? attrConstantNS2 : attrConstant2)(
              fullname,
              i,
              value,
            ),
    );
  }
  function attrInterpolate(name, i) {
    return function (t) {
      this.setAttribute(name, i.call(this, t));
    };
  }
  function attrInterpolateNS(fullname, i) {
    return function (t) {
      this.setAttributeNS(fullname.space, fullname.local, i.call(this, t));
    };
  }
  function attrTweenNS(fullname, value) {
    var t02, i0;
    function tween() {
      var i = value.apply(this, arguments);
      if (i !== i0) t02 = (i0 = i) && attrInterpolateNS(fullname, i);
      return t02;
    }
    tween._value = value;
    return tween;
  }
  function attrTween(name, value) {
    var t02, i0;
    function tween() {
      var i = value.apply(this, arguments);
      if (i !== i0) t02 = (i0 = i) && attrInterpolate(name, i);
      return t02;
    }
    tween._value = value;
    return tween;
  }
  function transition_attrTween(name, value) {
    var key = "attr." + name;
    if (arguments.length < 2) return (key = this.tween(key)) && key._value;
    if (value == null) return this.tween(key, null);
    if (typeof value !== "function") throw new Error();
    var fullname = namespace(name);
    return this.tween(
      key,
      (fullname.local ? attrTweenNS : attrTween)(fullname, value),
    );
  }
  function delayFunction(id2, value) {
    return function () {
      init(this, id2).delay = +value.apply(this, arguments);
    };
  }
  function delayConstant(id2, value) {
    return (
      (value = +value),
      function () {
        init(this, id2).delay = value;
      }
    );
  }
  function transition_delay(value) {
    var id2 = this._id;
    return arguments.length
      ? this.each(
          (typeof value === "function" ? delayFunction : delayConstant)(
            id2,
            value,
          ),
        )
      : get2(this.node(), id2).delay;
  }
  function durationFunction(id2, value) {
    return function () {
      set2(this, id2).duration = +value.apply(this, arguments);
    };
  }
  function durationConstant(id2, value) {
    return (
      (value = +value),
      function () {
        set2(this, id2).duration = value;
      }
    );
  }
  function transition_duration(value) {
    var id2 = this._id;
    return arguments.length
      ? this.each(
          (typeof value === "function" ? durationFunction : durationConstant)(
            id2,
            value,
          ),
        )
      : get2(this.node(), id2).duration;
  }
  function easeConstant(id2, value) {
    if (typeof value !== "function") throw new Error();
    return function () {
      set2(this, id2).ease = value;
    };
  }
  function transition_ease(value) {
    var id2 = this._id;
    return arguments.length
      ? this.each(easeConstant(id2, value))
      : get2(this.node(), id2).ease;
  }
  function easeVarying(id2, value) {
    return function () {
      var v = value.apply(this, arguments);
      if (typeof v !== "function") throw new Error();
      set2(this, id2).ease = v;
    };
  }
  function transition_easeVarying(value) {
    if (typeof value !== "function") throw new Error();
    return this.each(easeVarying(this._id, value));
  }
  function transition_filter(match) {
    if (typeof match !== "function") match = matcher(match);
    for (
      var groups = this._groups,
        m = groups.length,
        subgroups = new Array(m),
        j = 0;
      j < m;
      ++j
    ) {
      for (
        var group = groups[j],
          n = group.length,
          subgroup = (subgroups[j] = []),
          node,
          i = 0;
        i < n;
        ++i
      ) {
        if ((node = group[i]) && match.call(node, node.__data__, i, group)) {
          subgroup.push(node);
        }
      }
    }
    return new Transition(subgroups, this._parents, this._name, this._id);
  }
  function transition_merge(transition2) {
    if (transition2._id !== this._id) throw new Error();
    for (
      var groups0 = this._groups,
        groups1 = transition2._groups,
        m0 = groups0.length,
        m1 = groups1.length,
        m = Math.min(m0, m1),
        merges = new Array(m0),
        j = 0;
      j < m;
      ++j
    ) {
      for (
        var group0 = groups0[j],
          group1 = groups1[j],
          n = group0.length,
          merge = (merges[j] = new Array(n)),
          node,
          i = 0;
        i < n;
        ++i
      ) {
        if ((node = group0[i] || group1[i])) {
          merge[i] = node;
        }
      }
    }
    for (; j < m0; ++j) {
      merges[j] = groups0[j];
    }
    return new Transition(merges, this._parents, this._name, this._id);
  }
  function start(name) {
    return (name + "")
      .trim()
      .split(/^|\s+/)
      .every(function (t) {
        var i = t.indexOf(".");
        if (i >= 0) t = t.slice(0, i);
        return !t || t === "start";
      });
  }
  function onFunction(id2, name, listener) {
    var on0,
      on1,
      sit = start(name) ? init : set2;
    return function () {
      var schedule2 = sit(this, id2),
        on = schedule2.on;
      if (on !== on0) (on1 = (on0 = on).copy()).on(name, listener);
      schedule2.on = on1;
    };
  }
  function transition_on(name, listener) {
    var id2 = this._id;
    return arguments.length < 2
      ? get2(this.node(), id2).on.on(name)
      : this.each(onFunction(id2, name, listener));
  }
  function removeFunction(id2) {
    return function () {
      var parent = this.parentNode;
      for (var i in this.__transition) if (+i !== id2) return;
      if (parent) parent.removeChild(this);
    };
  }
  function transition_remove() {
    return this.on("end.remove", removeFunction(this._id));
  }
  function transition_select(select2) {
    var name = this._name,
      id2 = this._id;
    if (typeof select2 !== "function") select2 = selector(select2);
    for (
      var groups = this._groups,
        m = groups.length,
        subgroups = new Array(m),
        j = 0;
      j < m;
      ++j
    ) {
      for (
        var group = groups[j],
          n = group.length,
          subgroup = (subgroups[j] = new Array(n)),
          node,
          subnode,
          i = 0;
        i < n;
        ++i
      ) {
        if (
          (node = group[i]) &&
          (subnode = select2.call(node, node.__data__, i, group))
        ) {
          if ("__data__" in node) subnode.__data__ = node.__data__;
          subgroup[i] = subnode;
          schedule(subgroup[i], name, id2, i, subgroup, get2(node, id2));
        }
      }
    }
    return new Transition(subgroups, this._parents, name, id2);
  }
  function transition_selectAll(select2) {
    var name = this._name,
      id2 = this._id;
    if (typeof select2 !== "function") select2 = selectorAll(select2);
    for (
      var groups = this._groups,
        m = groups.length,
        subgroups = [],
        parents = [],
        j = 0;
      j < m;
      ++j
    ) {
      for (var group = groups[j], n = group.length, node, i = 0; i < n; ++i) {
        if ((node = group[i])) {
          for (
            var children2 = select2.call(node, node.__data__, i, group),
              child,
              inherit2 = get2(node, id2),
              k2 = 0,
              l = children2.length;
            k2 < l;
            ++k2
          ) {
            if ((child = children2[k2])) {
              schedule(child, name, id2, k2, children2, inherit2);
            }
          }
          subgroups.push(children2);
          parents.push(node);
        }
      }
    }
    return new Transition(subgroups, parents, name, id2);
  }
  var Selection2 = selection.prototype.constructor;
  function transition_selection() {
    return new Selection2(this._groups, this._parents);
  }
  function styleNull(name, interpolate2) {
    var string00, string10, interpolate0;
    return function () {
      var string0 = styleValue(this, name),
        string1 = (this.style.removeProperty(name), styleValue(this, name));
      return string0 === string1
        ? null
        : string0 === string00 && string1 === string10
          ? interpolate0
          : (interpolate0 = interpolate2(
              (string00 = string0),
              (string10 = string1),
            ));
    };
  }
  function styleRemove2(name) {
    return function () {
      this.style.removeProperty(name);
    };
  }
  function styleConstant2(name, interpolate2, value1) {
    var string00,
      string1 = value1 + "",
      interpolate0;
    return function () {
      var string0 = styleValue(this, name);
      return string0 === string1
        ? null
        : string0 === string00
          ? interpolate0
          : (interpolate0 = interpolate2((string00 = string0), value1));
    };
  }
  function styleFunction2(name, interpolate2, value) {
    var string00, string10, interpolate0;
    return function () {
      var string0 = styleValue(this, name),
        value1 = value(this),
        string1 = value1 + "";
      if (value1 == null)
        string1 = value1 =
          (this.style.removeProperty(name), styleValue(this, name));
      return string0 === string1
        ? null
        : string0 === string00 && string1 === string10
          ? interpolate0
          : ((string10 = string1),
            (interpolate0 = interpolate2((string00 = string0), value1)));
    };
  }
  function styleMaybeRemove(id2, name) {
    var on0,
      on1,
      listener0,
      key = "style." + name,
      event = "end." + key,
      remove2;
    return function () {
      var schedule2 = set2(this, id2),
        on = schedule2.on,
        listener =
          schedule2.value[key] == null
            ? remove2 || (remove2 = styleRemove2(name))
            : void 0;
      if (on !== on0 || listener0 !== listener)
        (on1 = (on0 = on).copy()).on(event, (listener0 = listener));
      schedule2.on = on1;
    };
  }
  function transition_style(name, value, priority) {
    var i =
      (name += "") === "transform" ? interpolateTransformCss : interpolate;
    return value == null
      ? this.styleTween(name, styleNull(name, i)).on(
          "end.style." + name,
          styleRemove2(name),
        )
      : typeof value === "function"
        ? this.styleTween(
            name,
            styleFunction2(name, i, tweenValue(this, "style." + name, value)),
          ).each(styleMaybeRemove(this._id, name))
        : this.styleTween(name, styleConstant2(name, i, value), priority).on(
            "end.style." + name,
            null,
          );
  }
  function styleInterpolate(name, i, priority) {
    return function (t) {
      this.style.setProperty(name, i.call(this, t), priority);
    };
  }
  function styleTween(name, value, priority) {
    var t, i0;
    function tween() {
      var i = value.apply(this, arguments);
      if (i !== i0) t = (i0 = i) && styleInterpolate(name, i, priority);
      return t;
    }
    tween._value = value;
    return tween;
  }
  function transition_styleTween(name, value, priority) {
    var key = "style." + (name += "");
    if (arguments.length < 2) return (key = this.tween(key)) && key._value;
    if (value == null) return this.tween(key, null);
    if (typeof value !== "function") throw new Error();
    return this.tween(
      key,
      styleTween(name, value, priority == null ? "" : priority),
    );
  }
  function textConstant2(value) {
    return function () {
      this.textContent = value;
    };
  }
  function textFunction2(value) {
    return function () {
      var value1 = value(this);
      this.textContent = value1 == null ? "" : value1;
    };
  }
  function transition_text(value) {
    return this.tween(
      "text",
      typeof value === "function"
        ? textFunction2(tweenValue(this, "text", value))
        : textConstant2(value == null ? "" : value + ""),
    );
  }
  function textInterpolate(i) {
    return function (t) {
      this.textContent = i.call(this, t);
    };
  }
  function textTween(value) {
    var t02, i0;
    function tween() {
      var i = value.apply(this, arguments);
      if (i !== i0) t02 = (i0 = i) && textInterpolate(i);
      return t02;
    }
    tween._value = value;
    return tween;
  }
  function transition_textTween(value) {
    var key = "text";
    if (arguments.length < 1) return (key = this.tween(key)) && key._value;
    if (value == null) return this.tween(key, null);
    if (typeof value !== "function") throw new Error();
    return this.tween(key, textTween(value));
  }
  function transition_transition() {
    var name = this._name,
      id0 = this._id,
      id1 = newId();
    for (var groups = this._groups, m = groups.length, j = 0; j < m; ++j) {
      for (var group = groups[j], n = group.length, node, i = 0; i < n; ++i) {
        if ((node = group[i])) {
          var inherit2 = get2(node, id0);
          schedule(node, name, id1, i, group, {
            time: inherit2.time + inherit2.delay + inherit2.duration,
            delay: 0,
            duration: inherit2.duration,
            ease: inherit2.ease,
          });
        }
      }
    }
    return new Transition(groups, this._parents, name, id1);
  }
  function transition_end() {
    var on0,
      on1,
      that = this,
      id2 = that._id,
      size = that.size();
    return new Promise(function (resolve, reject) {
      var cancel = { value: reject },
        end = {
          value: function () {
            if (--size === 0) resolve();
          },
        };
      that.each(function () {
        var schedule2 = set2(this, id2),
          on = schedule2.on;
        if (on !== on0) {
          on1 = (on0 = on).copy();
          on1._.cancel.push(cancel);
          on1._.interrupt.push(cancel);
          on1._.end.push(end);
        }
        schedule2.on = on1;
      });
      if (size === 0) resolve();
    });
  }
  var id = 0;
  function Transition(groups, parents, name, id2) {
    this._groups = groups;
    this._parents = parents;
    this._name = name;
    this._id = id2;
  }
  function transition(name) {
    return selection().transition(name);
  }
  function newId() {
    return ++id;
  }
  var selection_prototype = selection.prototype;
  Transition.prototype = transition.prototype = {
    constructor: Transition,
    select: transition_select,
    selectAll: transition_selectAll,
    selectChild: selection_prototype.selectChild,
    selectChildren: selection_prototype.selectChildren,
    filter: transition_filter,
    merge: transition_merge,
    selection: transition_selection,
    transition: transition_transition,
    call: selection_prototype.call,
    nodes: selection_prototype.nodes,
    node: selection_prototype.node,
    size: selection_prototype.size,
    empty: selection_prototype.empty,
    each: selection_prototype.each,
    on: transition_on,
    attr: transition_attr,
    attrTween: transition_attrTween,
    style: transition_style,
    styleTween: transition_styleTween,
    text: transition_text,
    textTween: transition_textTween,
    remove: transition_remove,
    tween: transition_tween,
    delay: transition_delay,
    duration: transition_duration,
    ease: transition_ease,
    easeVarying: transition_easeVarying,
    end: transition_end,
    [Symbol.iterator]: selection_prototype[Symbol.iterator],
  };
  var defaultTiming = {
    time: null,
    // Set on use.
    delay: 0,
    duration: 250,
    ease: cubicInOut,
  };
  function inherit(node, id2) {
    var timing;
    while (!(timing = node.__transition) || !(timing = timing[id2])) {
      if (!(node = node.parentNode)) {
        throw new Error(`transition ${id2} not found`);
      }
    }
    return timing;
  }
  function selection_transition(name) {
    var id2, timing;
    if (name instanceof Transition) {
      ((id2 = name._id), (name = name._name));
    } else {
      ((id2 = newId()),
        ((timing = defaultTiming).time = now()),
        (name = name == null ? null : name + ""));
    }
    for (var groups = this._groups, m = groups.length, j = 0; j < m; ++j) {
      for (var group = groups[j], n = group.length, node, i = 0; i < n; ++i) {
        if ((node = group[i])) {
          schedule(node, name, id2, i, group, timing || inherit(node, id2));
        }
      }
    }
    return new Transition(groups, this._parents, name, id2);
  }
  selection.prototype.interrupt = selection_interrupt;
  selection.prototype.transition = selection_transition;

  // node_modules/d3-array/dist/d3-array.mjs
  function ascending2(a2, b) {
    return a2 == null || b == null
      ? NaN
      : a2 < b
        ? -1
        : a2 > b
          ? 1
          : a2 >= b
            ? 0
            : NaN;
  }
  function descending(a2, b) {
    return a2 == null || b == null
      ? NaN
      : b < a2
        ? -1
        : b > a2
          ? 1
          : b >= a2
            ? 0
            : NaN;
  }
  function bisector(f) {
    let compare1, compare2, delta;
    if (f.length !== 2) {
      compare1 = ascending2;
      compare2 = (d, x2) => ascending2(f(d), x2);
      delta = (d, x2) => f(d) - x2;
    } else {
      compare1 = f === ascending2 || f === descending ? f : zero2;
      compare2 = f;
      delta = f;
    }
    function left(a2, x2, lo = 0, hi = a2.length) {
      if (lo < hi) {
        if (compare1(x2, x2) !== 0) return hi;
        do {
          const mid = (lo + hi) >>> 1;
          if (compare2(a2[mid], x2) < 0) lo = mid + 1;
          else hi = mid;
        } while (lo < hi);
      }
      return lo;
    }
    function right(a2, x2, lo = 0, hi = a2.length) {
      if (lo < hi) {
        if (compare1(x2, x2) !== 0) return hi;
        do {
          const mid = (lo + hi) >>> 1;
          if (compare2(a2[mid], x2) <= 0) lo = mid + 1;
          else hi = mid;
        } while (lo < hi);
      }
      return lo;
    }
    function center(a2, x2, lo = 0, hi = a2.length) {
      const i = left(a2, x2, lo, hi - 1);
      return i > lo && delta(a2[i - 1], x2) > -delta(a2[i], x2) ? i - 1 : i;
    }
    return { left, center, right };
  }
  function zero2() {
    return 0;
  }
  function number2(x2) {
    return x2 === null ? NaN : +x2;
  }
  var ascendingBisect = bisector(ascending2);
  var bisectRight = ascendingBisect.right;
  var bisectLeft = ascendingBisect.left;
  var bisectCenter = bisector(number2).center;
  var blur2 = Blur2(blurf);
  var blurImage = Blur2(blurfImage);
  function Blur2(blur) {
    return function (data, rx, ry = rx) {
      if (!((rx = +rx) >= 0)) throw new RangeError("invalid rx");
      if (!((ry = +ry) >= 0)) throw new RangeError("invalid ry");
      let { data: values, width, height } = data;
      if (!((width = Math.floor(width)) >= 0))
        throw new RangeError("invalid width");
      if (
        !(
          (height = Math.floor(
            height !== void 0 ? height : values.length / width,
          )) >= 0
        )
      )
        throw new RangeError("invalid height");
      if (!width || !height || (!rx && !ry)) return data;
      const blurx = rx && blur(rx);
      const blury = ry && blur(ry);
      const temp = values.slice();
      if (blurx && blury) {
        blurh(blurx, temp, values, width, height);
        blurh(blurx, values, temp, width, height);
        blurh(blurx, temp, values, width, height);
        blurv(blury, values, temp, width, height);
        blurv(blury, temp, values, width, height);
        blurv(blury, values, temp, width, height);
      } else if (blurx) {
        blurh(blurx, values, temp, width, height);
        blurh(blurx, temp, values, width, height);
        blurh(blurx, values, temp, width, height);
      } else if (blury) {
        blurv(blury, values, temp, width, height);
        blurv(blury, temp, values, width, height);
        blurv(blury, values, temp, width, height);
      }
      return data;
    };
  }
  function blurh(blur, T, S, w, h) {
    for (let y2 = 0, n = w * h; y2 < n;) {
      blur(T, S, y2, (y2 += w), 1);
    }
  }
  function blurv(blur, T, S, w, h) {
    for (let x2 = 0, n = w * h; x2 < w; ++x2) {
      blur(T, S, x2, x2 + n, w);
    }
  }
  function blurfImage(radius) {
    const blur = blurf(radius);
    return (T, S, start2, stop, step) => {
      ((start2 <<= 2), (stop <<= 2), (step <<= 2));
      blur(T, S, start2 + 0, stop + 0, step);
      blur(T, S, start2 + 1, stop + 1, step);
      blur(T, S, start2 + 2, stop + 2, step);
      blur(T, S, start2 + 3, stop + 3, step);
    };
  }
  function blurf(radius) {
    const radius0 = Math.floor(radius);
    if (radius0 === radius) return bluri(radius);
    const t = radius - radius0;
    const w = 2 * radius + 1;
    return (T, S, start2, stop, step) => {
      if (!((stop -= step) >= start2)) return;
      let sum = radius0 * S[start2];
      const s0 = step * radius0;
      const s1 = s0 + step;
      for (let i = start2, j = start2 + s0; i < j; i += step) {
        sum += S[Math.min(stop, i)];
      }
      for (let i = start2, j = stop; i <= j; i += step) {
        sum += S[Math.min(stop, i + s0)];
        T[i] =
          (sum +
            t * (S[Math.max(start2, i - s1)] + S[Math.min(stop, i + s1)])) /
          w;
        sum -= S[Math.max(start2, i - s0)];
      }
    };
  }
  function bluri(radius) {
    const w = 2 * radius + 1;
    return (T, S, start2, stop, step) => {
      if (!((stop -= step) >= start2)) return;
      let sum = radius * S[start2];
      const s2 = step * radius;
      for (let i = start2, j = start2 + s2; i < j; i += step) {
        sum += S[Math.min(stop, i)];
      }
      for (let i = start2, j = stop; i <= j; i += step) {
        sum += S[Math.min(stop, i + s2)];
        T[i] = sum / w;
        sum -= S[Math.max(start2, i - s2)];
      }
    };
  }
  var array2 = Array.prototype;
  var slice = array2.slice;
  var e10 = Math.sqrt(50);
  var e5 = Math.sqrt(10);
  var e2 = Math.sqrt(2);
  function min(values, valueof) {
    let min2;
    if (valueof === void 0) {
      for (const value of values) {
        if (
          value != null &&
          (min2 > value || (min2 === void 0 && value >= value))
        ) {
          min2 = value;
        }
      }
    } else {
      let index = -1;
      for (let value of values) {
        if (
          (value = valueof(value, ++index, values)) != null &&
          (min2 > value || (min2 === void 0 && value >= value))
        ) {
          min2 = value;
        }
      }
    }
    return min2;
  }
  var shuffle = shuffler(Math.random);
  function shuffler(random) {
    return function shuffle2(array3, i0 = 0, i1 = array3.length) {
      let m = i1 - (i0 = +i0);
      while (m) {
        const i = (random() * m--) | 0,
          t = array3[m + i0];
        array3[m + i0] = array3[i + i0];
        array3[i + i0] = t;
      }
      return array3;
    };
  }

  // node_modules/d3-hierarchy/dist/d3-hierarchy.mjs
  function count(node) {
    var sum = 0,
      children2 = node.children,
      i = children2 && children2.length;
    if (!i) sum = 1;
    else while (--i >= 0) sum += children2[i].value;
    node.value = sum;
  }
  function node_count() {
    return this.eachAfter(count);
  }
  function node_each(callback, that) {
    let index = -1;
    for (const node of this) {
      callback.call(that, node, ++index, this);
    }
    return this;
  }
  function node_eachBefore(callback, that) {
    var node = this,
      nodes = [node],
      children2,
      i,
      index = -1;
    while ((node = nodes.pop())) {
      callback.call(that, node, ++index, this);
      if ((children2 = node.children)) {
        for (i = children2.length - 1; i >= 0; --i) {
          nodes.push(children2[i]);
        }
      }
    }
    return this;
  }
  function node_eachAfter(callback, that) {
    var node = this,
      nodes = [node],
      next = [],
      children2,
      i,
      n,
      index = -1;
    while ((node = nodes.pop())) {
      next.push(node);
      if ((children2 = node.children)) {
        for (i = 0, n = children2.length; i < n; ++i) {
          nodes.push(children2[i]);
        }
      }
    }
    while ((node = next.pop())) {
      callback.call(that, node, ++index, this);
    }
    return this;
  }
  function node_find(callback, that) {
    let index = -1;
    for (const node of this) {
      if (callback.call(that, node, ++index, this)) {
        return node;
      }
    }
  }
  function node_sum(value) {
    return this.eachAfter(function (node) {
      var sum = +value(node.data) || 0,
        children2 = node.children,
        i = children2 && children2.length;
      while (--i >= 0) sum += children2[i].value;
      node.value = sum;
    });
  }
  function node_sort(compare) {
    return this.eachBefore(function (node) {
      if (node.children) {
        node.children.sort(compare);
      }
    });
  }
  function node_path(end) {
    var start2 = this,
      ancestor = leastCommonAncestor(start2, end),
      nodes = [start2];
    while (start2 !== ancestor) {
      start2 = start2.parent;
      nodes.push(start2);
    }
    var k2 = nodes.length;
    while (end !== ancestor) {
      nodes.splice(k2, 0, end);
      end = end.parent;
    }
    return nodes;
  }
  function leastCommonAncestor(a2, b) {
    if (a2 === b) return a2;
    var aNodes = a2.ancestors(),
      bNodes = b.ancestors(),
      c = null;
    a2 = aNodes.pop();
    b = bNodes.pop();
    while (a2 === b) {
      c = a2;
      a2 = aNodes.pop();
      b = bNodes.pop();
    }
    return c;
  }
  function node_ancestors() {
    var node = this,
      nodes = [node];
    while ((node = node.parent)) {
      nodes.push(node);
    }
    return nodes;
  }
  function node_descendants() {
    return Array.from(this);
  }
  function node_leaves() {
    var leaves = [];
    this.eachBefore(function (node) {
      if (!node.children) {
        leaves.push(node);
      }
    });
    return leaves;
  }
  function node_links() {
    var root2 = this,
      links = [];
    root2.each(function (node) {
      if (node !== root2) {
        links.push({ source: node.parent, target: node });
      }
    });
    return links;
  }
  function* node_iterator() {
    var node = this,
      current,
      next = [node],
      children2,
      i,
      n;
    do {
      ((current = next.reverse()), (next = []));
      while ((node = current.pop())) {
        yield node;
        if ((children2 = node.children)) {
          for (i = 0, n = children2.length; i < n; ++i) {
            next.push(children2[i]);
          }
        }
      }
    } while (next.length);
  }
  function hierarchy(data, children2) {
    if (data instanceof Map) {
      data = [void 0, data];
      if (children2 === void 0) children2 = mapChildren;
    } else if (children2 === void 0) {
      children2 = objectChildren;
    }
    var root2 = new Node$1(data),
      node,
      nodes = [root2],
      child,
      childs,
      i,
      n;
    while ((node = nodes.pop())) {
      if (
        (childs = children2(node.data)) &&
        (n = (childs = Array.from(childs)).length)
      ) {
        node.children = childs;
        for (i = n - 1; i >= 0; --i) {
          nodes.push((child = childs[i] = new Node$1(childs[i])));
          child.parent = node;
          child.depth = node.depth + 1;
        }
      }
    }
    return root2.eachBefore(computeHeight);
  }
  function node_copy() {
    return hierarchy(this).eachBefore(copyData);
  }
  function objectChildren(d) {
    return d.children;
  }
  function mapChildren(d) {
    return Array.isArray(d) ? d[1] : null;
  }
  function copyData(node) {
    if (node.data.value !== void 0) node.value = node.data.value;
    node.data = node.data.data;
  }
  function computeHeight(node) {
    var height = 0;
    do node.height = height;
    while ((node = node.parent) && node.height < ++height);
  }
  function Node$1(data) {
    this.data = data;
    this.depth = this.height = 0;
    this.parent = null;
  }
  Node$1.prototype = hierarchy.prototype = {
    constructor: Node$1,
    count: node_count,
    each: node_each,
    eachAfter: node_eachAfter,
    eachBefore: node_eachBefore,
    find: node_find,
    sum: node_sum,
    sort: node_sort,
    path: node_path,
    ancestors: node_ancestors,
    descendants: node_descendants,
    leaves: node_leaves,
    links: node_links,
    copy: node_copy,
    [Symbol.iterator]: node_iterator,
  };
  function optional(f) {
    return f == null ? null : required(f);
  }
  function required(f) {
    if (typeof f !== "function") throw new Error();
    return f;
  }
  function treemapDice(parent, x0, y0, x1, y1) {
    var nodes = parent.children,
      node,
      i = -1,
      n = nodes.length,
      k2 = parent.value && (x1 - x0) / parent.value;
    while (++i < n) {
      ((node = nodes[i]), (node.y0 = y0), (node.y1 = y1));
      ((node.x0 = x0), (node.x1 = x0 += node.value * k2));
    }
  }
  var preroot = { depth: -1 };
  var ambiguous = {};
  var imputed = {};
  function defaultId(d) {
    return d.id;
  }
  function defaultParentId(d) {
    return d.parentId;
  }
  function stratify() {
    var id2 = defaultId,
      parentId = defaultParentId,
      path2;
    function stratify2(data) {
      var nodes = Array.from(data),
        currentId = id2,
        currentParentId = parentId,
        n,
        d,
        i,
        root2,
        parent,
        node,
        nodeId,
        nodeKey,
        nodeByKey = /* @__PURE__ */ new Map();
      if (path2 != null) {
        const I = nodes.map((d2, i2) => normalize(path2(d2, i2, data)));
        const P = I.map(parentof);
        const S = new Set(I).add("");
        for (const i2 of P) {
          if (!S.has(i2)) {
            S.add(i2);
            I.push(i2);
            P.push(parentof(i2));
            nodes.push(imputed);
          }
        }
        currentId = (_, i2) => I[i2];
        currentParentId = (_, i2) => P[i2];
      }
      for (i = 0, n = nodes.length; i < n; ++i) {
        ((d = nodes[i]), (node = nodes[i] = new Node$1(d)));
        if ((nodeId = currentId(d, i, data)) != null && (nodeId += "")) {
          nodeKey = node.id = nodeId;
          nodeByKey.set(nodeKey, nodeByKey.has(nodeKey) ? ambiguous : node);
        }
        if ((nodeId = currentParentId(d, i, data)) != null && (nodeId += "")) {
          node.parent = nodeId;
        }
      }
      for (i = 0; i < n; ++i) {
        node = nodes[i];
        if ((nodeId = node.parent)) {
          parent = nodeByKey.get(nodeId);
          if (!parent) throw new Error("missing: " + nodeId);
          if (parent === ambiguous) throw new Error("ambiguous: " + nodeId);
          if (parent.children) parent.children.push(node);
          else parent.children = [node];
          node.parent = parent;
        } else {
          if (root2) throw new Error("multiple roots");
          root2 = node;
        }
      }
      if (!root2) throw new Error("no root");
      if (path2 != null) {
        while (root2.data === imputed && root2.children.length === 1) {
          ((root2 = root2.children[0]), --n);
        }
        for (let i2 = nodes.length - 1; i2 >= 0; --i2) {
          node = nodes[i2];
          if (node.data !== imputed) break;
          node.data = null;
        }
      }
      root2.parent = preroot;
      root2
        .eachBefore(function (node2) {
          node2.depth = node2.parent.depth + 1;
          --n;
        })
        .eachBefore(computeHeight);
      root2.parent = null;
      if (n > 0) throw new Error("cycle");
      return root2;
    }
    stratify2.id = function (x2) {
      return arguments.length ? ((id2 = optional(x2)), stratify2) : id2;
    };
    stratify2.parentId = function (x2) {
      return arguments.length
        ? ((parentId = optional(x2)), stratify2)
        : parentId;
    };
    stratify2.path = function (x2) {
      return arguments.length ? ((path2 = optional(x2)), stratify2) : path2;
    };
    return stratify2;
  }
  function normalize(path2) {
    path2 = `${path2}`;
    let i = path2.length;
    if (slash(path2, i - 1) && !slash(path2, i - 2)) path2 = path2.slice(0, -1);
    return path2[0] === "/" ? path2 : `/${path2}`;
  }
  function parentof(path2) {
    let i = path2.length;
    if (i < 2) return "";
    while (--i > 1) if (slash(path2, i)) break;
    return path2.slice(0, i);
  }
  function slash(path2, i) {
    if (path2[i] === "/") {
      let k2 = 0;
      while (i > 0 && path2[--i] === "\\") ++k2;
      if ((k2 & 1) === 0) return true;
    }
    return false;
  }
  function defaultSeparation(a2, b) {
    return a2.parent === b.parent ? 1 : 2;
  }
  function nextLeft(v) {
    var children2 = v.children;
    return children2 ? children2[0] : v.t;
  }
  function nextRight(v) {
    var children2 = v.children;
    return children2 ? children2[children2.length - 1] : v.t;
  }
  function moveSubtree(wm, wp, shift) {
    var change = shift / (wp.i - wm.i);
    wp.c -= change;
    wp.s += shift;
    wm.c += change;
    wp.z += shift;
    wp.m += shift;
  }
  function executeShifts(v) {
    var shift = 0,
      change = 0,
      children2 = v.children,
      i = children2.length,
      w;
    while (--i >= 0) {
      w = children2[i];
      w.z += shift;
      w.m += shift;
      shift += w.s + (change += w.c);
    }
  }
  function nextAncestor(vim, v, ancestor) {
    return vim.a.parent === v.parent ? vim.a : ancestor;
  }
  function TreeNode(node, i) {
    this._ = node;
    this.parent = null;
    this.children = null;
    this.A = null;
    this.a = this;
    this.z = 0;
    this.m = 0;
    this.c = 0;
    this.s = 0;
    this.t = null;
    this.i = i;
  }
  TreeNode.prototype = Object.create(Node$1.prototype);
  function treeRoot(root2) {
    var tree2 = new TreeNode(root2, 0),
      node,
      nodes = [tree2],
      child,
      children2,
      i,
      n;
    while ((node = nodes.pop())) {
      if ((children2 = node._.children)) {
        node.children = new Array((n = children2.length));
        for (i = n - 1; i >= 0; --i) {
          nodes.push(
            (child = node.children[i] = new TreeNode(children2[i], i)),
          );
          child.parent = node;
        }
      }
    }
    (tree2.parent = new TreeNode(null, 0)).children = [tree2];
    return tree2;
  }
  function tree() {
    var separation = defaultSeparation,
      dx = 1,
      dy = 1,
      nodeSize = null;
    function tree2(root2) {
      var t = treeRoot(root2);
      (t.eachAfter(firstWalk), (t.parent.m = -t.z));
      t.eachBefore(secondWalk);
      if (nodeSize) root2.eachBefore(sizeNode);
      else {
        var left = root2,
          right = root2,
          bottom = root2;
        root2.eachBefore(function (node) {
          if (node.x < left.x) left = node;
          if (node.x > right.x) right = node;
          if (node.depth > bottom.depth) bottom = node;
        });
        var s2 = left === right ? 1 : separation(left, right) / 2,
          tx = s2 - left.x,
          kx2 = dx / (right.x + s2 + tx),
          ky2 = dy / (bottom.depth || 1);
        root2.eachBefore(function (node) {
          node.x = (node.x + tx) * kx2;
          node.y = node.depth * ky2;
        });
      }
      return root2;
    }
    function firstWalk(v) {
      var children2 = v.children,
        siblings = v.parent.children,
        w = v.i ? siblings[v.i - 1] : null;
      if (children2) {
        executeShifts(v);
        var midpoint = (children2[0].z + children2[children2.length - 1].z) / 2;
        if (w) {
          v.z = w.z + separation(v._, w._);
          v.m = v.z - midpoint;
        } else {
          v.z = midpoint;
        }
      } else if (w) {
        v.z = w.z + separation(v._, w._);
      }
      v.parent.A = apportion(v, w, v.parent.A || siblings[0]);
    }
    function secondWalk(v) {
      v._.x = v.z + v.parent.m;
      v.m += v.parent.m;
    }
    function apportion(v, w, ancestor) {
      if (w) {
        var vip = v,
          vop = v,
          vim = w,
          vom = vip.parent.children[0],
          sip = vip.m,
          sop = vop.m,
          sim = vim.m,
          som = vom.m,
          shift;
        while (((vim = nextRight(vim)), (vip = nextLeft(vip)), vim && vip)) {
          vom = nextLeft(vom);
          vop = nextRight(vop);
          vop.a = v;
          shift = vim.z + sim - vip.z - sip + separation(vim._, vip._);
          if (shift > 0) {
            moveSubtree(nextAncestor(vim, v, ancestor), v, shift);
            sip += shift;
            sop += shift;
          }
          sim += vim.m;
          sip += vip.m;
          som += vom.m;
          sop += vop.m;
        }
        if (vim && !nextRight(vop)) {
          vop.t = vim;
          vop.m += sim - sop;
        }
        if (vip && !nextLeft(vom)) {
          vom.t = vip;
          vom.m += sip - som;
          ancestor = v;
        }
      }
      return ancestor;
    }
    function sizeNode(node) {
      node.x *= dx;
      node.y = node.depth * dy;
    }
    tree2.separation = function (x2) {
      return arguments.length ? ((separation = x2), tree2) : separation;
    };
    tree2.size = function (x2) {
      return arguments.length
        ? ((nodeSize = false), (dx = +x2[0]), (dy = +x2[1]), tree2)
        : nodeSize
          ? null
          : [dx, dy];
    };
    tree2.nodeSize = function (x2) {
      return arguments.length
        ? ((nodeSize = true), (dx = +x2[0]), (dy = +x2[1]), tree2)
        : nodeSize
          ? [dx, dy]
          : null;
    };
    return tree2;
  }
  function treemapSlice(parent, x0, y0, x1, y1) {
    var nodes = parent.children,
      node,
      i = -1,
      n = nodes.length,
      k2 = parent.value && (y1 - y0) / parent.value;
    while (++i < n) {
      ((node = nodes[i]), (node.x0 = x0), (node.x1 = x1));
      ((node.y0 = y0), (node.y1 = y0 += node.value * k2));
    }
  }
  var phi = (1 + Math.sqrt(5)) / 2;
  function squarifyRatio(ratio, parent, x0, y0, x1, y1) {
    var rows = [],
      nodes = parent.children,
      row,
      nodeValue,
      i0 = 0,
      i1 = 0,
      n = nodes.length,
      dx,
      dy,
      value = parent.value,
      sumValue,
      minValue,
      maxValue,
      newRatio,
      minRatio,
      alpha,
      beta;
    while (i0 < n) {
      ((dx = x1 - x0), (dy = y1 - y0));
      do sumValue = nodes[i1++].value;
      while (!sumValue && i1 < n);
      minValue = maxValue = sumValue;
      alpha = Math.max(dy / dx, dx / dy) / (value * ratio);
      beta = sumValue * sumValue * alpha;
      minRatio = Math.max(maxValue / beta, beta / minValue);
      for (; i1 < n; ++i1) {
        sumValue += nodeValue = nodes[i1].value;
        if (nodeValue < minValue) minValue = nodeValue;
        if (nodeValue > maxValue) maxValue = nodeValue;
        beta = sumValue * sumValue * alpha;
        newRatio = Math.max(maxValue / beta, beta / minValue);
        if (newRatio > minRatio) {
          sumValue -= nodeValue;
          break;
        }
        minRatio = newRatio;
      }
      rows.push(
        (row = {
          value: sumValue,
          dice: dx < dy,
          children: nodes.slice(i0, i1),
        }),
      );
      if (row.dice)
        treemapDice(
          row,
          x0,
          y0,
          x1,
          value ? (y0 += (dy * sumValue) / value) : y1,
        );
      else
        treemapSlice(
          row,
          x0,
          y0,
          value ? (x0 += (dx * sumValue) / value) : x1,
          y1,
        );
      ((value -= sumValue), (i0 = i1));
    }
    return rows;
  }
  var squarify = (function custom10(ratio) {
    function squarify2(parent, x0, y0, x1, y1) {
      squarifyRatio(ratio, parent, x0, y0, x1, y1);
    }
    squarify2.ratio = function (x2) {
      return custom10((x2 = +x2) > 1 ? x2 : 1);
    };
    return squarify2;
  })(phi);
  var resquarify = (function custom11(ratio) {
    function resquarify2(parent, x0, y0, x1, y1) {
      if ((rows = parent._squarify) && rows.ratio === ratio) {
        var rows,
          row,
          nodes,
          i,
          j = -1,
          n,
          m = rows.length,
          value = parent.value;
        while (++j < m) {
          ((row = rows[j]), (nodes = row.children));
          for (i = row.value = 0, n = nodes.length; i < n; ++i)
            row.value += nodes[i].value;
          if (row.dice)
            treemapDice(
              row,
              x0,
              y0,
              x1,
              value ? (y0 += ((y1 - y0) * row.value) / value) : y1,
            );
          else
            treemapSlice(
              row,
              x0,
              y0,
              value ? (x0 += ((x1 - x0) * row.value) / value) : x1,
              y1,
            );
          value -= row.value;
        }
      } else {
        parent._squarify = rows = squarifyRatio(ratio, parent, x0, y0, x1, y1);
        rows.ratio = ratio;
      }
    }
    resquarify2.ratio = function (x2) {
      return custom11((x2 = +x2) > 1 ? x2 : 1);
    };
    return resquarify2;
  })(phi);

  // node_modules/d3-path/dist/d3-path.mjs
  var pi2 = Math.PI;
  var tau2 = 2 * pi2;
  var epsilon = 1e-6;
  var tauEpsilon = tau2 - epsilon;
  function append(strings) {
    this._ += strings[0];
    for (let i = 1, n = strings.length; i < n; ++i) {
      this._ += arguments[i] + strings[i];
    }
  }
  function appendRound(digits) {
    let d = Math.floor(digits);
    if (!(d >= 0)) throw new Error(`invalid digits: ${digits}`);
    if (d > 15) return append;
    const k2 = 10 ** d;
    return function (strings) {
      this._ += strings[0];
      for (let i = 1, n = strings.length; i < n; ++i) {
        this._ += Math.round(arguments[i] * k2) / k2 + strings[i];
      }
    };
  }
  function equal(x0, y0, x1, y1) {
    return x0 === x1 && y0 === y1;
  }
  function equalRound(digits) {
    const d = Math.floor(digits);
    if (!(d <= 15)) return equal;
    const k2 = 10 ** d;
    const r = function (value) {
      return Math.round(value * k2);
    };
    return function (x0, y0, x1, y1) {
      return r(x0) === r(x1) && r(y0) === r(y1);
    };
  }
  var Path = class {
    constructor(digits) {
      this._x0 =
        this._y0 = // start of current subpath
        this._x1 =
        this._y1 =
          null;
      this._ = "";
      this._append = digits == null ? append : appendRound(digits);
      this._equal = digits == null ? equal : equalRound(digits);
    }
    moveTo(x2, y2) {
      this
        ._append`M${(this._x0 = this._x1 = +x2)},${(this._y0 = this._y1 = +y2)}`;
    }
    closePath() {
      if (this._x1 !== null) {
        ((this._x1 = this._x0), (this._y1 = this._y0));
        this._append`Z`;
      }
    }
    lineTo(x2, y2) {
      this._append`L${(this._x1 = +x2)},${(this._y1 = +y2)}`;
    }
    quadraticCurveTo(x1, y1, x2, y2) {
      this._append`Q${+x1},${+y1},${(this._x1 = +x2)},${(this._y1 = +y2)}`;
    }
    bezierCurveTo(x1, y1, x2, y2, x3, y3) {
      this
        ._append`C${+x1},${+y1},${+x2},${+y2},${(this._x1 = +x3)},${(this._y1 = +y3)}`;
    }
    arcTo(x1, y1, x2, y2, r) {
      ((x1 = +x1), (y1 = +y1), (x2 = +x2), (y2 = +y2), (r = +r));
      if (r < 0) throw new Error(`negative radius: ${r}`);
      let x0 = this._x1,
        y0 = this._y1,
        x21 = x2 - x1,
        y21 = y2 - y1,
        x01 = x0 - x1,
        y01 = y0 - y1,
        l01_2 = x01 * x01 + y01 * y01;
      if (this._x1 === null) {
        this._append`M${(this._x1 = x1)},${(this._y1 = y1)}`;
      } else if (!(l01_2 > epsilon));
      else if (!(Math.abs(y01 * x21 - y21 * x01) > epsilon) || !r) {
        this._append`L${(this._x1 = x1)},${(this._y1 = y1)}`;
      } else {
        let x20 = x2 - x0,
          y20 = y2 - y0,
          l21_2 = x21 * x21 + y21 * y21,
          l20_2 = x20 * x20 + y20 * y20,
          l21 = Math.sqrt(l21_2),
          l01 = Math.sqrt(l01_2),
          l =
            r *
            Math.tan(
              (pi2 - Math.acos((l21_2 + l01_2 - l20_2) / (2 * l21 * l01))) / 2,
            ),
          t01 = l / l01,
          t21 = l / l21;
        if (Math.abs(t01 - 1) > epsilon) {
          this._append`L${x1 + t01 * x01},${y1 + t01 * y01}`;
        }
        this
          ._append`A${r},${r},0,0,${+(y01 * x20 > x01 * y20)},${(this._x1 = x1 + t21 * x21)},${(this._y1 = y1 + t21 * y21)}`;
      }
    }
    arc(x2, y2, r, a0, a1, ccw) {
      ((x2 = +x2), (y2 = +y2), (r = +r), (ccw = !!ccw));
      if (r < 0) throw new Error(`negative radius: ${r}`);
      let dx = r * Math.cos(a0),
        dy = r * Math.sin(a0),
        x0 = x2 + dx,
        y0 = y2 + dy,
        cw = 1 ^ ccw,
        da = ccw ? a0 - a1 : a1 - a0;
      if (this._x1 === null) {
        this._append`M${x0},${y0}`;
      } else if (
        Math.abs(this._x1 - x0) > epsilon ||
        Math.abs(this._y1 - y0) > epsilon
      ) {
        this._append`L${x0},${y0}`;
      }
      if (!r) return;
      if (da < 0) da = (da % tau2) + tau2;
      if (da > tauEpsilon) {
        this
          ._append`A${r},${r},0,1,${cw},${x2 - dx},${y2 - dy}A${r},${r},0,1,${cw},${(this._x1 = x0)},${(this._y1 = y0)}`;
      } else if (da > epsilon) {
        const x1 = x2 + r * Math.cos(a1);
        const y1 = y2 + r * Math.sin(a1);
        if (da >= pi2 && this._equal(x0, y0, x1, y1)) {
          da /= 2;
          let a00 = a0 + da;
          this
            ._append`A${r},${r},0,${+(da >= pi2)},${cw},${x2 + r * Math.cos(a00)},${y2 + r * Math.sin(a00)}`;
        }
        this
          ._append`A${r},${r},0,${+(da >= pi2)},${cw},${(this._x1 = x1)},${(this._y1 = y1)}`;
      }
    }
    rect(x2, y2, w, h) {
      this
        ._append`M${(this._x0 = this._x1 = +x2)},${(this._y0 = this._y1 = +y2)}h${(w = +w)}v${+h}h${-w}Z`;
    }
    toString() {
      return this._;
    }
  };
  function path() {
    return new Path();
  }
  path.prototype = Path.prototype;

  // node_modules/d3-shape/dist/d3-shape.mjs
  function constant3(x2) {
    return function constant5() {
      return x2;
    };
  }
  var cos = Math.cos;
  var sin = Math.sin;
  var sqrt = Math.sqrt;
  var epsilon3 = 1e-12;
  var pi3 = Math.PI;
  var halfPi2 = pi3 / 2;
  var tau3 = 2 * pi3;
  function withPath(shape) {
    let digits = 3;
    shape.digits = function (_) {
      if (!arguments.length) return digits;
      if (_ == null) {
        digits = null;
      } else {
        const d = Math.floor(_);
        if (!(d >= 0)) throw new RangeError(`invalid digits: ${_}`);
        digits = d;
      }
      return shape;
    };
    return () => new Path(digits);
  }
  var slice2 = Array.prototype.slice;
  function Linear(context) {
    this._context = context;
  }
  Linear.prototype = {
    areaStart: function () {
      this._line = 0;
    },
    areaEnd: function () {
      this._line = NaN;
    },
    lineStart: function () {
      this._point = 0;
    },
    lineEnd: function () {
      if (this._line || (this._line !== 0 && this._point === 1))
        this._context.closePath();
      this._line = 1 - this._line;
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      switch (this._point) {
        case 0:
          this._point = 1;
          this._line
            ? this._context.lineTo(x2, y2)
            : this._context.moveTo(x2, y2);
          break;
        case 1:
          this._point = 2;
        // falls through
        default:
          this._context.lineTo(x2, y2);
          break;
      }
    },
  };
  function curveLinear(context) {
    return new Linear(context);
  }
  function x(p) {
    return p[0];
  }
  function y(p) {
    return p[1];
  }
  var curveRadialLinear = curveRadial(curveLinear);
  function Radial(curve) {
    this._curve = curve;
  }
  Radial.prototype = {
    areaStart: function () {
      this._curve.areaStart();
    },
    areaEnd: function () {
      this._curve.areaEnd();
    },
    lineStart: function () {
      this._curve.lineStart();
    },
    lineEnd: function () {
      this._curve.lineEnd();
    },
    point: function (a2, r) {
      this._curve.point(r * Math.sin(a2), r * -Math.cos(a2));
    },
  };
  function curveRadial(curve) {
    function radial(context) {
      return new Radial(curve(context));
    }
    radial._curve = curve;
    return radial;
  }
  var Bump = class {
    constructor(context, x2) {
      this._context = context;
      this._x = x2;
    }
    areaStart() {
      this._line = 0;
    }
    areaEnd() {
      this._line = NaN;
    }
    lineStart() {
      this._point = 0;
    }
    lineEnd() {
      if (this._line || (this._line !== 0 && this._point === 1))
        this._context.closePath();
      this._line = 1 - this._line;
    }
    point(x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      switch (this._point) {
        case 0: {
          this._point = 1;
          if (this._line) this._context.lineTo(x2, y2);
          else this._context.moveTo(x2, y2);
          break;
        }
        case 1:
          this._point = 2;
        // falls through
        default: {
          if (this._x)
            this._context.bezierCurveTo(
              (this._x0 = (this._x0 + x2) / 2),
              this._y0,
              this._x0,
              y2,
              x2,
              y2,
            );
          else
            this._context.bezierCurveTo(
              this._x0,
              (this._y0 = (this._y0 + y2) / 2),
              x2,
              this._y0,
              x2,
              y2,
            );
          break;
        }
      }
      ((this._x0 = x2), (this._y0 = y2));
    }
  };
  function bumpX(context) {
    return new Bump(context, true);
  }
  function linkSource(d) {
    return d.source;
  }
  function linkTarget(d) {
    return d.target;
  }
  function link(curve) {
    let source = linkSource,
      target = linkTarget,
      x$1 = x,
      y$1 = y,
      context = null,
      output = null,
      path2 = withPath(link2);
    function link2() {
      let buffer;
      const argv = slice2.call(arguments);
      const s2 = source.apply(this, argv);
      const t = target.apply(this, argv);
      if (context == null) output = curve((buffer = path2()));
      output.lineStart();
      ((argv[0] = s2),
        output.point(+x$1.apply(this, argv), +y$1.apply(this, argv)));
      ((argv[0] = t),
        output.point(+x$1.apply(this, argv), +y$1.apply(this, argv)));
      output.lineEnd();
      if (buffer) return ((output = null), buffer + "" || null);
    }
    link2.source = function (_) {
      return arguments.length ? ((source = _), link2) : source;
    };
    link2.target = function (_) {
      return arguments.length ? ((target = _), link2) : target;
    };
    link2.x = function (_) {
      return arguments.length
        ? ((x$1 = typeof _ === "function" ? _ : constant3(+_)), link2)
        : x$1;
    };
    link2.y = function (_) {
      return arguments.length
        ? ((y$1 = typeof _ === "function" ? _ : constant3(+_)), link2)
        : y$1;
    };
    link2.context = function (_) {
      return arguments.length
        ? (_ == null
            ? (context = output = null)
            : (output = curve((context = _))),
          link2)
        : context;
    };
    return link2;
  }
  function linkHorizontal() {
    return link(bumpX);
  }
  var sqrt3$2 = sqrt(3);
  var tan30 = sqrt(1 / 3);
  var tan30_2 = tan30 * 2;
  var kr = sin(pi3 / 10) / sin((7 * pi3) / 10);
  var kx = sin(tau3 / 10) * kr;
  var ky = -cos(tau3 / 10) * kr;
  var sqrt3$1 = sqrt(3);
  var sqrt3 = sqrt(3);
  var s = sqrt(3) / 2;
  var k = 1 / sqrt(12);
  var a = (k / 2 + 1) * 3;
  function noop2() {}
  function point$3(that, x2, y2) {
    that._context.bezierCurveTo(
      (2 * that._x0 + that._x1) / 3,
      (2 * that._y0 + that._y1) / 3,
      (that._x0 + 2 * that._x1) / 3,
      (that._y0 + 2 * that._y1) / 3,
      (that._x0 + 4 * that._x1 + x2) / 6,
      (that._y0 + 4 * that._y1 + y2) / 6,
    );
  }
  function Basis(context) {
    this._context = context;
  }
  Basis.prototype = {
    areaStart: function () {
      this._line = 0;
    },
    areaEnd: function () {
      this._line = NaN;
    },
    lineStart: function () {
      this._x0 = this._x1 = this._y0 = this._y1 = NaN;
      this._point = 0;
    },
    lineEnd: function () {
      switch (this._point) {
        case 3:
          point$3(this, this._x1, this._y1);
        // falls through
        case 2:
          this._context.lineTo(this._x1, this._y1);
          break;
      }
      if (this._line || (this._line !== 0 && this._point === 1))
        this._context.closePath();
      this._line = 1 - this._line;
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      switch (this._point) {
        case 0:
          this._point = 1;
          this._line
            ? this._context.lineTo(x2, y2)
            : this._context.moveTo(x2, y2);
          break;
        case 1:
          this._point = 2;
          break;
        case 2:
          this._point = 3;
          this._context.lineTo(
            (5 * this._x0 + this._x1) / 6,
            (5 * this._y0 + this._y1) / 6,
          );
        // falls through
        default:
          point$3(this, x2, y2);
          break;
      }
      ((this._x0 = this._x1), (this._x1 = x2));
      ((this._y0 = this._y1), (this._y1 = y2));
    },
  };
  function BasisClosed(context) {
    this._context = context;
  }
  BasisClosed.prototype = {
    areaStart: noop2,
    areaEnd: noop2,
    lineStart: function () {
      this._x0 =
        this._x1 =
        this._x2 =
        this._x3 =
        this._x4 =
        this._y0 =
        this._y1 =
        this._y2 =
        this._y3 =
        this._y4 =
          NaN;
      this._point = 0;
    },
    lineEnd: function () {
      switch (this._point) {
        case 1: {
          this._context.moveTo(this._x2, this._y2);
          this._context.closePath();
          break;
        }
        case 2: {
          this._context.moveTo(
            (this._x2 + 2 * this._x3) / 3,
            (this._y2 + 2 * this._y3) / 3,
          );
          this._context.lineTo(
            (this._x3 + 2 * this._x2) / 3,
            (this._y3 + 2 * this._y2) / 3,
          );
          this._context.closePath();
          break;
        }
        case 3: {
          this.point(this._x2, this._y2);
          this.point(this._x3, this._y3);
          this.point(this._x4, this._y4);
          break;
        }
      }
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      switch (this._point) {
        case 0:
          this._point = 1;
          ((this._x2 = x2), (this._y2 = y2));
          break;
        case 1:
          this._point = 2;
          ((this._x3 = x2), (this._y3 = y2));
          break;
        case 2:
          this._point = 3;
          ((this._x4 = x2), (this._y4 = y2));
          this._context.moveTo(
            (this._x0 + 4 * this._x1 + x2) / 6,
            (this._y0 + 4 * this._y1 + y2) / 6,
          );
          break;
        default:
          point$3(this, x2, y2);
          break;
      }
      ((this._x0 = this._x1), (this._x1 = x2));
      ((this._y0 = this._y1), (this._y1 = y2));
    },
  };
  function BasisOpen(context) {
    this._context = context;
  }
  BasisOpen.prototype = {
    areaStart: function () {
      this._line = 0;
    },
    areaEnd: function () {
      this._line = NaN;
    },
    lineStart: function () {
      this._x0 = this._x1 = this._y0 = this._y1 = NaN;
      this._point = 0;
    },
    lineEnd: function () {
      if (this._line || (this._line !== 0 && this._point === 3))
        this._context.closePath();
      this._line = 1 - this._line;
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      switch (this._point) {
        case 0:
          this._point = 1;
          break;
        case 1:
          this._point = 2;
          break;
        case 2:
          this._point = 3;
          var x0 = (this._x0 + 4 * this._x1 + x2) / 6,
            y0 = (this._y0 + 4 * this._y1 + y2) / 6;
          this._line
            ? this._context.lineTo(x0, y0)
            : this._context.moveTo(x0, y0);
          break;
        case 3:
          this._point = 4;
        // falls through
        default:
          point$3(this, x2, y2);
          break;
      }
      ((this._x0 = this._x1), (this._x1 = x2));
      ((this._y0 = this._y1), (this._y1 = y2));
    },
  };
  function Bundle(context, beta) {
    this._basis = new Basis(context);
    this._beta = beta;
  }
  Bundle.prototype = {
    lineStart: function () {
      this._x = [];
      this._y = [];
      this._basis.lineStart();
    },
    lineEnd: function () {
      var x2 = this._x,
        y2 = this._y,
        j = x2.length - 1;
      if (j > 0) {
        var x0 = x2[0],
          y0 = y2[0],
          dx = x2[j] - x0,
          dy = y2[j] - y0,
          i = -1,
          t;
        while (++i <= j) {
          t = i / j;
          this._basis.point(
            this._beta * x2[i] + (1 - this._beta) * (x0 + t * dx),
            this._beta * y2[i] + (1 - this._beta) * (y0 + t * dy),
          );
        }
      }
      this._x = this._y = null;
      this._basis.lineEnd();
    },
    point: function (x2, y2) {
      this._x.push(+x2);
      this._y.push(+y2);
    },
  };
  var bundle = (function custom12(beta) {
    function bundle2(context) {
      return beta === 1 ? new Basis(context) : new Bundle(context, beta);
    }
    bundle2.beta = function (beta2) {
      return custom12(+beta2);
    };
    return bundle2;
  })(0.85);
  function point$2(that, x2, y2) {
    that._context.bezierCurveTo(
      that._x1 + that._k * (that._x2 - that._x0),
      that._y1 + that._k * (that._y2 - that._y0),
      that._x2 + that._k * (that._x1 - x2),
      that._y2 + that._k * (that._y1 - y2),
      that._x2,
      that._y2,
    );
  }
  function Cardinal(context, tension) {
    this._context = context;
    this._k = (1 - tension) / 6;
  }
  Cardinal.prototype = {
    areaStart: function () {
      this._line = 0;
    },
    areaEnd: function () {
      this._line = NaN;
    },
    lineStart: function () {
      this._x0 = this._x1 = this._x2 = this._y0 = this._y1 = this._y2 = NaN;
      this._point = 0;
    },
    lineEnd: function () {
      switch (this._point) {
        case 2:
          this._context.lineTo(this._x2, this._y2);
          break;
        case 3:
          point$2(this, this._x1, this._y1);
          break;
      }
      if (this._line || (this._line !== 0 && this._point === 1))
        this._context.closePath();
      this._line = 1 - this._line;
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      switch (this._point) {
        case 0:
          this._point = 1;
          this._line
            ? this._context.lineTo(x2, y2)
            : this._context.moveTo(x2, y2);
          break;
        case 1:
          this._point = 2;
          ((this._x1 = x2), (this._y1 = y2));
          break;
        case 2:
          this._point = 3;
        // falls through
        default:
          point$2(this, x2, y2);
          break;
      }
      ((this._x0 = this._x1), (this._x1 = this._x2), (this._x2 = x2));
      ((this._y0 = this._y1), (this._y1 = this._y2), (this._y2 = y2));
    },
  };
  var cardinal = (function custom13(tension) {
    function cardinal2(context) {
      return new Cardinal(context, tension);
    }
    cardinal2.tension = function (tension2) {
      return custom13(+tension2);
    };
    return cardinal2;
  })(0);
  function CardinalClosed(context, tension) {
    this._context = context;
    this._k = (1 - tension) / 6;
  }
  CardinalClosed.prototype = {
    areaStart: noop2,
    areaEnd: noop2,
    lineStart: function () {
      this._x0 =
        this._x1 =
        this._x2 =
        this._x3 =
        this._x4 =
        this._x5 =
        this._y0 =
        this._y1 =
        this._y2 =
        this._y3 =
        this._y4 =
        this._y5 =
          NaN;
      this._point = 0;
    },
    lineEnd: function () {
      switch (this._point) {
        case 1: {
          this._context.moveTo(this._x3, this._y3);
          this._context.closePath();
          break;
        }
        case 2: {
          this._context.lineTo(this._x3, this._y3);
          this._context.closePath();
          break;
        }
        case 3: {
          this.point(this._x3, this._y3);
          this.point(this._x4, this._y4);
          this.point(this._x5, this._y5);
          break;
        }
      }
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      switch (this._point) {
        case 0:
          this._point = 1;
          ((this._x3 = x2), (this._y3 = y2));
          break;
        case 1:
          this._point = 2;
          this._context.moveTo((this._x4 = x2), (this._y4 = y2));
          break;
        case 2:
          this._point = 3;
          ((this._x5 = x2), (this._y5 = y2));
          break;
        default:
          point$2(this, x2, y2);
          break;
      }
      ((this._x0 = this._x1), (this._x1 = this._x2), (this._x2 = x2));
      ((this._y0 = this._y1), (this._y1 = this._y2), (this._y2 = y2));
    },
  };
  var cardinalClosed = (function custom14(tension) {
    function cardinal2(context) {
      return new CardinalClosed(context, tension);
    }
    cardinal2.tension = function (tension2) {
      return custom14(+tension2);
    };
    return cardinal2;
  })(0);
  function CardinalOpen(context, tension) {
    this._context = context;
    this._k = (1 - tension) / 6;
  }
  CardinalOpen.prototype = {
    areaStart: function () {
      this._line = 0;
    },
    areaEnd: function () {
      this._line = NaN;
    },
    lineStart: function () {
      this._x0 = this._x1 = this._x2 = this._y0 = this._y1 = this._y2 = NaN;
      this._point = 0;
    },
    lineEnd: function () {
      if (this._line || (this._line !== 0 && this._point === 3))
        this._context.closePath();
      this._line = 1 - this._line;
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      switch (this._point) {
        case 0:
          this._point = 1;
          break;
        case 1:
          this._point = 2;
          break;
        case 2:
          this._point = 3;
          this._line
            ? this._context.lineTo(this._x2, this._y2)
            : this._context.moveTo(this._x2, this._y2);
          break;
        case 3:
          this._point = 4;
        // falls through
        default:
          point$2(this, x2, y2);
          break;
      }
      ((this._x0 = this._x1), (this._x1 = this._x2), (this._x2 = x2));
      ((this._y0 = this._y1), (this._y1 = this._y2), (this._y2 = y2));
    },
  };
  var cardinalOpen = (function custom15(tension) {
    function cardinal2(context) {
      return new CardinalOpen(context, tension);
    }
    cardinal2.tension = function (tension2) {
      return custom15(+tension2);
    };
    return cardinal2;
  })(0);
  function point$1(that, x2, y2) {
    var x1 = that._x1,
      y1 = that._y1,
      x22 = that._x2,
      y22 = that._y2;
    if (that._l01_a > epsilon3) {
      var a2 = 2 * that._l01_2a + 3 * that._l01_a * that._l12_a + that._l12_2a,
        n = 3 * that._l01_a * (that._l01_a + that._l12_a);
      x1 = (x1 * a2 - that._x0 * that._l12_2a + that._x2 * that._l01_2a) / n;
      y1 = (y1 * a2 - that._y0 * that._l12_2a + that._y2 * that._l01_2a) / n;
    }
    if (that._l23_a > epsilon3) {
      var b = 2 * that._l23_2a + 3 * that._l23_a * that._l12_a + that._l12_2a,
        m = 3 * that._l23_a * (that._l23_a + that._l12_a);
      x22 = (x22 * b + that._x1 * that._l23_2a - x2 * that._l12_2a) / m;
      y22 = (y22 * b + that._y1 * that._l23_2a - y2 * that._l12_2a) / m;
    }
    that._context.bezierCurveTo(x1, y1, x22, y22, that._x2, that._y2);
  }
  function CatmullRom(context, alpha) {
    this._context = context;
    this._alpha = alpha;
  }
  CatmullRom.prototype = {
    areaStart: function () {
      this._line = 0;
    },
    areaEnd: function () {
      this._line = NaN;
    },
    lineStart: function () {
      this._x0 = this._x1 = this._x2 = this._y0 = this._y1 = this._y2 = NaN;
      this._l01_a =
        this._l12_a =
        this._l23_a =
        this._l01_2a =
        this._l12_2a =
        this._l23_2a =
        this._point =
          0;
    },
    lineEnd: function () {
      switch (this._point) {
        case 2:
          this._context.lineTo(this._x2, this._y2);
          break;
        case 3:
          this.point(this._x2, this._y2);
          break;
      }
      if (this._line || (this._line !== 0 && this._point === 1))
        this._context.closePath();
      this._line = 1 - this._line;
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      if (this._point) {
        var x23 = this._x2 - x2,
          y23 = this._y2 - y2;
        this._l23_a = Math.sqrt(
          (this._l23_2a = Math.pow(x23 * x23 + y23 * y23, this._alpha)),
        );
      }
      switch (this._point) {
        case 0:
          this._point = 1;
          this._line
            ? this._context.lineTo(x2, y2)
            : this._context.moveTo(x2, y2);
          break;
        case 1:
          this._point = 2;
          break;
        case 2:
          this._point = 3;
        // falls through
        default:
          point$1(this, x2, y2);
          break;
      }
      ((this._l01_a = this._l12_a), (this._l12_a = this._l23_a));
      ((this._l01_2a = this._l12_2a), (this._l12_2a = this._l23_2a));
      ((this._x0 = this._x1), (this._x1 = this._x2), (this._x2 = x2));
      ((this._y0 = this._y1), (this._y1 = this._y2), (this._y2 = y2));
    },
  };
  var catmullRom = (function custom16(alpha) {
    function catmullRom2(context) {
      return alpha ? new CatmullRom(context, alpha) : new Cardinal(context, 0);
    }
    catmullRom2.alpha = function (alpha2) {
      return custom16(+alpha2);
    };
    return catmullRom2;
  })(0.5);
  function CatmullRomClosed(context, alpha) {
    this._context = context;
    this._alpha = alpha;
  }
  CatmullRomClosed.prototype = {
    areaStart: noop2,
    areaEnd: noop2,
    lineStart: function () {
      this._x0 =
        this._x1 =
        this._x2 =
        this._x3 =
        this._x4 =
        this._x5 =
        this._y0 =
        this._y1 =
        this._y2 =
        this._y3 =
        this._y4 =
        this._y5 =
          NaN;
      this._l01_a =
        this._l12_a =
        this._l23_a =
        this._l01_2a =
        this._l12_2a =
        this._l23_2a =
        this._point =
          0;
    },
    lineEnd: function () {
      switch (this._point) {
        case 1: {
          this._context.moveTo(this._x3, this._y3);
          this._context.closePath();
          break;
        }
        case 2: {
          this._context.lineTo(this._x3, this._y3);
          this._context.closePath();
          break;
        }
        case 3: {
          this.point(this._x3, this._y3);
          this.point(this._x4, this._y4);
          this.point(this._x5, this._y5);
          break;
        }
      }
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      if (this._point) {
        var x23 = this._x2 - x2,
          y23 = this._y2 - y2;
        this._l23_a = Math.sqrt(
          (this._l23_2a = Math.pow(x23 * x23 + y23 * y23, this._alpha)),
        );
      }
      switch (this._point) {
        case 0:
          this._point = 1;
          ((this._x3 = x2), (this._y3 = y2));
          break;
        case 1:
          this._point = 2;
          this._context.moveTo((this._x4 = x2), (this._y4 = y2));
          break;
        case 2:
          this._point = 3;
          ((this._x5 = x2), (this._y5 = y2));
          break;
        default:
          point$1(this, x2, y2);
          break;
      }
      ((this._l01_a = this._l12_a), (this._l12_a = this._l23_a));
      ((this._l01_2a = this._l12_2a), (this._l12_2a = this._l23_2a));
      ((this._x0 = this._x1), (this._x1 = this._x2), (this._x2 = x2));
      ((this._y0 = this._y1), (this._y1 = this._y2), (this._y2 = y2));
    },
  };
  var catmullRomClosed = (function custom17(alpha) {
    function catmullRom2(context) {
      return alpha
        ? new CatmullRomClosed(context, alpha)
        : new CardinalClosed(context, 0);
    }
    catmullRom2.alpha = function (alpha2) {
      return custom17(+alpha2);
    };
    return catmullRom2;
  })(0.5);
  function CatmullRomOpen(context, alpha) {
    this._context = context;
    this._alpha = alpha;
  }
  CatmullRomOpen.prototype = {
    areaStart: function () {
      this._line = 0;
    },
    areaEnd: function () {
      this._line = NaN;
    },
    lineStart: function () {
      this._x0 = this._x1 = this._x2 = this._y0 = this._y1 = this._y2 = NaN;
      this._l01_a =
        this._l12_a =
        this._l23_a =
        this._l01_2a =
        this._l12_2a =
        this._l23_2a =
        this._point =
          0;
    },
    lineEnd: function () {
      if (this._line || (this._line !== 0 && this._point === 3))
        this._context.closePath();
      this._line = 1 - this._line;
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      if (this._point) {
        var x23 = this._x2 - x2,
          y23 = this._y2 - y2;
        this._l23_a = Math.sqrt(
          (this._l23_2a = Math.pow(x23 * x23 + y23 * y23, this._alpha)),
        );
      }
      switch (this._point) {
        case 0:
          this._point = 1;
          break;
        case 1:
          this._point = 2;
          break;
        case 2:
          this._point = 3;
          this._line
            ? this._context.lineTo(this._x2, this._y2)
            : this._context.moveTo(this._x2, this._y2);
          break;
        case 3:
          this._point = 4;
        // falls through
        default:
          point$1(this, x2, y2);
          break;
      }
      ((this._l01_a = this._l12_a), (this._l12_a = this._l23_a));
      ((this._l01_2a = this._l12_2a), (this._l12_2a = this._l23_2a));
      ((this._x0 = this._x1), (this._x1 = this._x2), (this._x2 = x2));
      ((this._y0 = this._y1), (this._y1 = this._y2), (this._y2 = y2));
    },
  };
  var catmullRomOpen = (function custom18(alpha) {
    function catmullRom2(context) {
      return alpha
        ? new CatmullRomOpen(context, alpha)
        : new CardinalOpen(context, 0);
    }
    catmullRom2.alpha = function (alpha2) {
      return custom18(+alpha2);
    };
    return catmullRom2;
  })(0.5);
  function LinearClosed(context) {
    this._context = context;
  }
  LinearClosed.prototype = {
    areaStart: noop2,
    areaEnd: noop2,
    lineStart: function () {
      this._point = 0;
    },
    lineEnd: function () {
      if (this._point) this._context.closePath();
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      if (this._point) this._context.lineTo(x2, y2);
      else ((this._point = 1), this._context.moveTo(x2, y2));
    },
  };
  function sign(x2) {
    return x2 < 0 ? -1 : 1;
  }
  function slope3(that, x2, y2) {
    var h0 = that._x1 - that._x0,
      h1 = x2 - that._x1,
      s0 = (that._y1 - that._y0) / (h0 || (h1 < 0 && -0)),
      s1 = (y2 - that._y1) / (h1 || (h0 < 0 && -0)),
      p = (s0 * h1 + s1 * h0) / (h0 + h1);
    return (
      (sign(s0) + sign(s1)) *
        Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0
    );
  }
  function slope2(that, t) {
    var h = that._x1 - that._x0;
    return h ? ((3 * (that._y1 - that._y0)) / h - t) / 2 : t;
  }
  function point(that, t02, t12) {
    var x0 = that._x0,
      y0 = that._y0,
      x1 = that._x1,
      y1 = that._y1,
      dx = (x1 - x0) / 3;
    that._context.bezierCurveTo(
      x0 + dx,
      y0 + dx * t02,
      x1 - dx,
      y1 - dx * t12,
      x1,
      y1,
    );
  }
  function MonotoneX(context) {
    this._context = context;
  }
  MonotoneX.prototype = {
    areaStart: function () {
      this._line = 0;
    },
    areaEnd: function () {
      this._line = NaN;
    },
    lineStart: function () {
      this._x0 = this._x1 = this._y0 = this._y1 = this._t0 = NaN;
      this._point = 0;
    },
    lineEnd: function () {
      switch (this._point) {
        case 2:
          this._context.lineTo(this._x1, this._y1);
          break;
        case 3:
          point(this, this._t0, slope2(this, this._t0));
          break;
      }
      if (this._line || (this._line !== 0 && this._point === 1))
        this._context.closePath();
      this._line = 1 - this._line;
    },
    point: function (x2, y2) {
      var t12 = NaN;
      ((x2 = +x2), (y2 = +y2));
      if (x2 === this._x1 && y2 === this._y1) return;
      switch (this._point) {
        case 0:
          this._point = 1;
          this._line
            ? this._context.lineTo(x2, y2)
            : this._context.moveTo(x2, y2);
          break;
        case 1:
          this._point = 2;
          break;
        case 2:
          this._point = 3;
          point(this, slope2(this, (t12 = slope3(this, x2, y2))), t12);
          break;
        default:
          point(this, this._t0, (t12 = slope3(this, x2, y2)));
          break;
      }
      ((this._x0 = this._x1), (this._x1 = x2));
      ((this._y0 = this._y1), (this._y1 = y2));
      this._t0 = t12;
    },
  };
  function MonotoneY(context) {
    this._context = new ReflectContext(context);
  }
  (MonotoneY.prototype = Object.create(MonotoneX.prototype)).point = function (
    x2,
    y2,
  ) {
    MonotoneX.prototype.point.call(this, y2, x2);
  };
  function ReflectContext(context) {
    this._context = context;
  }
  ReflectContext.prototype = {
    moveTo: function (x2, y2) {
      this._context.moveTo(y2, x2);
    },
    closePath: function () {
      this._context.closePath();
    },
    lineTo: function (x2, y2) {
      this._context.lineTo(y2, x2);
    },
    bezierCurveTo: function (x1, y1, x2, y2, x3, y3) {
      this._context.bezierCurveTo(y1, x1, y2, x2, y3, x3);
    },
  };
  function Natural(context) {
    this._context = context;
  }
  Natural.prototype = {
    areaStart: function () {
      this._line = 0;
    },
    areaEnd: function () {
      this._line = NaN;
    },
    lineStart: function () {
      this._x = [];
      this._y = [];
    },
    lineEnd: function () {
      var x2 = this._x,
        y2 = this._y,
        n = x2.length;
      if (n) {
        this._line
          ? this._context.lineTo(x2[0], y2[0])
          : this._context.moveTo(x2[0], y2[0]);
        if (n === 2) {
          this._context.lineTo(x2[1], y2[1]);
        } else {
          var px = controlPoints(x2),
            py = controlPoints(y2);
          for (var i0 = 0, i1 = 1; i1 < n; ++i0, ++i1) {
            this._context.bezierCurveTo(
              px[0][i0],
              py[0][i0],
              px[1][i0],
              py[1][i0],
              x2[i1],
              y2[i1],
            );
          }
        }
      }
      if (this._line || (this._line !== 0 && n === 1))
        this._context.closePath();
      this._line = 1 - this._line;
      this._x = this._y = null;
    },
    point: function (x2, y2) {
      this._x.push(+x2);
      this._y.push(+y2);
    },
  };
  function controlPoints(x2) {
    var i,
      n = x2.length - 1,
      m,
      a2 = new Array(n),
      b = new Array(n),
      r = new Array(n);
    ((a2[0] = 0), (b[0] = 2), (r[0] = x2[0] + 2 * x2[1]));
    for (i = 1; i < n - 1; ++i)
      ((a2[i] = 1), (b[i] = 4), (r[i] = 4 * x2[i] + 2 * x2[i + 1]));
    ((a2[n - 1] = 2), (b[n - 1] = 7), (r[n - 1] = 8 * x2[n - 1] + x2[n]));
    for (i = 1; i < n; ++i)
      ((m = a2[i] / b[i - 1]), (b[i] -= m), (r[i] -= m * r[i - 1]));
    a2[n - 1] = r[n - 1] / b[n - 1];
    for (i = n - 2; i >= 0; --i) a2[i] = (r[i] - a2[i + 1]) / b[i];
    b[n - 1] = (x2[n] + a2[n - 1]) / 2;
    for (i = 0; i < n - 1; ++i) b[i] = 2 * x2[i + 1] - a2[i + 1];
    return [a2, b];
  }
  function Step(context, t) {
    this._context = context;
    this._t = t;
  }
  Step.prototype = {
    areaStart: function () {
      this._line = 0;
    },
    areaEnd: function () {
      this._line = NaN;
    },
    lineStart: function () {
      this._x = this._y = NaN;
      this._point = 0;
    },
    lineEnd: function () {
      if (0 < this._t && this._t < 1 && this._point === 2)
        this._context.lineTo(this._x, this._y);
      if (this._line || (this._line !== 0 && this._point === 1))
        this._context.closePath();
      if (this._line >= 0)
        ((this._t = 1 - this._t), (this._line = 1 - this._line));
    },
    point: function (x2, y2) {
      ((x2 = +x2), (y2 = +y2));
      switch (this._point) {
        case 0:
          this._point = 1;
          this._line
            ? this._context.lineTo(x2, y2)
            : this._context.moveTo(x2, y2);
          break;
        case 1:
          this._point = 2;
        // falls through
        default: {
          if (this._t <= 0) {
            this._context.lineTo(this._x, y2);
            this._context.lineTo(x2, y2);
          } else {
            var x1 = this._x * (1 - this._t) + x2 * this._t;
            this._context.lineTo(x1, this._y);
            this._context.lineTo(x1, y2);
          }
          break;
        }
      }
      ((this._x = x2), (this._y = y2));
    },
  };

  // node_modules/d3-drag/dist/d3-drag.mjs
  var nonpassivecapture = { capture: true, passive: false };
  function noevent(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function nodrag(view) {
    var root2 = view.document.documentElement,
      selection2 = select(view).on(
        "dragstart.drag",
        noevent,
        nonpassivecapture,
      );
    if ("onselectstart" in root2) {
      selection2.on("selectstart.drag", noevent, nonpassivecapture);
    } else {
      root2.__noselect = root2.style.MozUserSelect;
      root2.style.MozUserSelect = "none";
    }
  }
  function yesdrag(view, noclick) {
    var root2 = view.document.documentElement,
      selection2 = select(view).on("dragstart.drag", null);
    if (noclick) {
      selection2.on("click.drag", noevent, nonpassivecapture);
      setTimeout(function () {
        selection2.on("click.drag", null);
      }, 0);
    }
    if ("onselectstart" in root2) {
      selection2.on("selectstart.drag", null);
    } else {
      root2.style.MozUserSelect = root2.__noselect;
      delete root2.__noselect;
    }
  }
  function DragEvent(
    type,
    {
      sourceEvent: sourceEvent2,
      subject,
      target,
      identifier,
      active,
      x: x2,
      y: y2,
      dx,
      dy,
      dispatch: dispatch2,
    },
  ) {
    Object.defineProperties(this, {
      type: { value: type, enumerable: true, configurable: true },
      sourceEvent: {
        value: sourceEvent2,
        enumerable: true,
        configurable: true,
      },
      subject: { value: subject, enumerable: true, configurable: true },
      target: { value: target, enumerable: true, configurable: true },
      identifier: { value: identifier, enumerable: true, configurable: true },
      active: { value: active, enumerable: true, configurable: true },
      x: { value: x2, enumerable: true, configurable: true },
      y: { value: y2, enumerable: true, configurable: true },
      dx: { value: dx, enumerable: true, configurable: true },
      dy: { value: dy, enumerable: true, configurable: true },
      _: { value: dispatch2 },
    });
  }
  DragEvent.prototype.on = function () {
    var value = this._.on.apply(this._, arguments);
    return value === this._ ? this : value;
  };

  // node_modules/d3-zoom/dist/d3-zoom.mjs
  var constant4 = (x2) => () => x2;
  function ZoomEvent(
    type,
    {
      sourceEvent: sourceEvent2,
      target,
      transform: transform2,
      dispatch: dispatch2,
    },
  ) {
    Object.defineProperties(this, {
      type: { value: type, enumerable: true, configurable: true },
      sourceEvent: {
        value: sourceEvent2,
        enumerable: true,
        configurable: true,
      },
      target: { value: target, enumerable: true, configurable: true },
      transform: { value: transform2, enumerable: true, configurable: true },
      _: { value: dispatch2 },
    });
  }
  function Transform(k2, x2, y2) {
    this.k = k2;
    this.x = x2;
    this.y = y2;
  }
  Transform.prototype = {
    constructor: Transform,
    scale: function (k2) {
      return k2 === 1 ? this : new Transform(this.k * k2, this.x, this.y);
    },
    translate: function (x2, y2) {
      return (x2 === 0) & (y2 === 0)
        ? this
        : new Transform(this.k, this.x + this.k * x2, this.y + this.k * y2);
    },
    apply: function (point2) {
      return [point2[0] * this.k + this.x, point2[1] * this.k + this.y];
    },
    applyX: function (x2) {
      return x2 * this.k + this.x;
    },
    applyY: function (y2) {
      return y2 * this.k + this.y;
    },
    invert: function (location) {
      return [(location[0] - this.x) / this.k, (location[1] - this.y) / this.k];
    },
    invertX: function (x2) {
      return (x2 - this.x) / this.k;
    },
    invertY: function (y2) {
      return (y2 - this.y) / this.k;
    },
    rescaleX: function (x2) {
      return x2
        .copy()
        .domain(x2.range().map(this.invertX, this).map(x2.invert, x2));
    },
    rescaleY: function (y2) {
      return y2
        .copy()
        .domain(y2.range().map(this.invertY, this).map(y2.invert, y2));
    },
    toString: function () {
      return "translate(" + this.x + "," + this.y + ") scale(" + this.k + ")";
    },
  };
  var identity2 = new Transform(1, 0, 0);
  transform.prototype = Transform.prototype;
  function transform(node) {
    while (!node.__zoom) if (!(node = node.parentNode)) return identity2;
    return node.__zoom;
  }
  function nopropagation(event) {
    event.stopImmediatePropagation();
  }
  function noevent2(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function defaultFilter(event) {
    return (!event.ctrlKey || event.type === "wheel") && !event.button;
  }
  function defaultExtent() {
    var e = this;
    if (e instanceof SVGElement) {
      e = e.ownerSVGElement || e;
      if (e.hasAttribute("viewBox")) {
        e = e.viewBox.baseVal;
        return [
          [e.x, e.y],
          [e.x + e.width, e.y + e.height],
        ];
      }
      return [
        [0, 0],
        [e.width.baseVal.value, e.height.baseVal.value],
      ];
    }
    return [
      [0, 0],
      [e.clientWidth, e.clientHeight],
    ];
  }
  function defaultTransform() {
    return this.__zoom || identity2;
  }
  function defaultWheelDelta(event) {
    return (
      -event.deltaY *
      (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 2e-3) *
      (event.ctrlKey ? 10 : 1)
    );
  }
  function defaultTouchable() {
    return navigator.maxTouchPoints || "ontouchstart" in this;
  }
  function defaultConstrain(transform2, extent, translateExtent) {
    var dx0 = transform2.invertX(extent[0][0]) - translateExtent[0][0],
      dx1 = transform2.invertX(extent[1][0]) - translateExtent[1][0],
      dy0 = transform2.invertY(extent[0][1]) - translateExtent[0][1],
      dy1 = transform2.invertY(extent[1][1]) - translateExtent[1][1];
    return transform2.translate(
      dx1 > dx0 ? (dx0 + dx1) / 2 : Math.min(0, dx0) || Math.max(0, dx1),
      dy1 > dy0 ? (dy0 + dy1) / 2 : Math.min(0, dy0) || Math.max(0, dy1),
    );
  }
  function zoom2() {
    var filter2 = defaultFilter,
      extent = defaultExtent,
      constrain = defaultConstrain,
      wheelDelta = defaultWheelDelta,
      touchable = defaultTouchable,
      scaleExtent = [0, Infinity],
      translateExtent = [
        [-Infinity, -Infinity],
        [Infinity, Infinity],
      ],
      duration = 250,
      interpolate2 = zoom,
      listeners = dispatch("start", "zoom", "end"),
      touchstarting,
      touchfirst,
      touchending,
      touchDelay = 500,
      wheelDelay = 150,
      clickDistance2 = 0,
      tapDistance = 10;
    function zoom3(selection2) {
      selection2
        .property("__zoom", defaultTransform)
        .on("wheel.zoom", wheeled, { passive: false })
        .on("mousedown.zoom", mousedowned)
        .on("dblclick.zoom", dblclicked)
        .filter(touchable)
        .on("touchstart.zoom", touchstarted)
        .on("touchmove.zoom", touchmoved)
        .on("touchend.zoom touchcancel.zoom", touchended)
        .style("-webkit-tap-highlight-color", "rgba(0,0,0,0)");
    }
    zoom3.transform = function (collection, transform2, point2, event) {
      var selection2 = collection.selection
        ? collection.selection()
        : collection;
      selection2.property("__zoom", defaultTransform);
      if (collection !== selection2) {
        schedule2(collection, transform2, point2, event);
      } else {
        selection2.interrupt().each(function () {
          gesture(this, arguments)
            .event(event)
            .start()
            .zoom(
              null,
              typeof transform2 === "function"
                ? transform2.apply(this, arguments)
                : transform2,
            )
            .end();
        });
      }
    };
    zoom3.scaleBy = function (selection2, k2, p, event) {
      zoom3.scaleTo(
        selection2,
        function () {
          var k0 = this.__zoom.k,
            k1 = typeof k2 === "function" ? k2.apply(this, arguments) : k2;
          return k0 * k1;
        },
        p,
        event,
      );
    };
    zoom3.scaleTo = function (selection2, k2, p, event) {
      zoom3.transform(
        selection2,
        function () {
          var e = extent.apply(this, arguments),
            t02 = this.__zoom,
            p0 =
              p == null
                ? centroid(e)
                : typeof p === "function"
                  ? p.apply(this, arguments)
                  : p,
            p1 = t02.invert(p0),
            k1 = typeof k2 === "function" ? k2.apply(this, arguments) : k2;
          return constrain(
            translate(scale(t02, k1), p0, p1),
            e,
            translateExtent,
          );
        },
        p,
        event,
      );
    };
    zoom3.translateBy = function (selection2, x2, y2, event) {
      zoom3.transform(
        selection2,
        function () {
          return constrain(
            this.__zoom.translate(
              typeof x2 === "function" ? x2.apply(this, arguments) : x2,
              typeof y2 === "function" ? y2.apply(this, arguments) : y2,
            ),
            extent.apply(this, arguments),
            translateExtent,
          );
        },
        null,
        event,
      );
    };
    zoom3.translateTo = function (selection2, x2, y2, p, event) {
      zoom3.transform(
        selection2,
        function () {
          var e = extent.apply(this, arguments),
            t = this.__zoom,
            p0 =
              p == null
                ? centroid(e)
                : typeof p === "function"
                  ? p.apply(this, arguments)
                  : p;
          return constrain(
            identity2
              .translate(p0[0], p0[1])
              .scale(t.k)
              .translate(
                typeof x2 === "function" ? -x2.apply(this, arguments) : -x2,
                typeof y2 === "function" ? -y2.apply(this, arguments) : -y2,
              ),
            e,
            translateExtent,
          );
        },
        p,
        event,
      );
    };
    function scale(transform2, k2) {
      k2 = Math.max(scaleExtent[0], Math.min(scaleExtent[1], k2));
      return k2 === transform2.k
        ? transform2
        : new Transform(k2, transform2.x, transform2.y);
    }
    function translate(transform2, p0, p1) {
      var x2 = p0[0] - p1[0] * transform2.k,
        y2 = p0[1] - p1[1] * transform2.k;
      return x2 === transform2.x && y2 === transform2.y
        ? transform2
        : new Transform(transform2.k, x2, y2);
    }
    function centroid(extent2) {
      return [
        (+extent2[0][0] + +extent2[1][0]) / 2,
        (+extent2[0][1] + +extent2[1][1]) / 2,
      ];
    }
    function schedule2(transition2, transform2, point2, event) {
      transition2
        .on("start.zoom", function () {
          gesture(this, arguments).event(event).start();
        })
        .on("interrupt.zoom end.zoom", function () {
          gesture(this, arguments).event(event).end();
        })
        .tween("zoom", function () {
          var that = this,
            args = arguments,
            g = gesture(that, args).event(event),
            e = extent.apply(that, args),
            p =
              point2 == null
                ? centroid(e)
                : typeof point2 === "function"
                  ? point2.apply(that, args)
                  : point2,
            w = Math.max(e[1][0] - e[0][0], e[1][1] - e[0][1]),
            a2 = that.__zoom,
            b =
              typeof transform2 === "function"
                ? transform2.apply(that, args)
                : transform2,
            i = interpolate2(
              a2.invert(p).concat(w / a2.k),
              b.invert(p).concat(w / b.k),
            );
          return function (t) {
            if (t === 1) t = b;
            else {
              var l = i(t),
                k2 = w / l[2];
              t = new Transform(k2, p[0] - l[0] * k2, p[1] - l[1] * k2);
            }
            g.zoom(null, t);
          };
        });
    }
    function gesture(that, args, clean) {
      return (!clean && that.__zooming) || new Gesture(that, args);
    }
    function Gesture(that, args) {
      this.that = that;
      this.args = args;
      this.active = 0;
      this.sourceEvent = null;
      this.extent = extent.apply(that, args);
      this.taps = 0;
    }
    Gesture.prototype = {
      event: function (event) {
        if (event) this.sourceEvent = event;
        return this;
      },
      start: function () {
        if (++this.active === 1) {
          this.that.__zooming = this;
          this.emit("start");
        }
        return this;
      },
      zoom: function (key, transform2) {
        if (this.mouse && key !== "mouse")
          this.mouse[1] = transform2.invert(this.mouse[0]);
        if (this.touch0 && key !== "touch")
          this.touch0[1] = transform2.invert(this.touch0[0]);
        if (this.touch1 && key !== "touch")
          this.touch1[1] = transform2.invert(this.touch1[0]);
        this.that.__zoom = transform2;
        this.emit("zoom");
        return this;
      },
      end: function () {
        if (--this.active === 0) {
          delete this.that.__zooming;
          this.emit("end");
        }
        return this;
      },
      emit: function (type) {
        var d = select(this.that).datum();
        listeners.call(
          type,
          this.that,
          new ZoomEvent(type, {
            sourceEvent: this.sourceEvent,
            target: zoom3,
            transform: this.that.__zoom,
            dispatch: listeners,
          }),
          d,
        );
      },
    };
    function wheeled(event, ...args) {
      if (!filter2.apply(this, arguments)) return;
      var g = gesture(this, args).event(event),
        t = this.__zoom,
        k2 = Math.max(
          scaleExtent[0],
          Math.min(
            scaleExtent[1],
            t.k * Math.pow(2, wheelDelta.apply(this, arguments)),
          ),
        ),
        p = pointer(event);
      if (g.wheel) {
        if (g.mouse[0][0] !== p[0] || g.mouse[0][1] !== p[1]) {
          g.mouse[1] = t.invert((g.mouse[0] = p));
        }
        clearTimeout(g.wheel);
      } else if (t.k === k2) return;
      else {
        g.mouse = [p, t.invert(p)];
        interrupt(this);
        g.start();
      }
      noevent2(event);
      g.wheel = setTimeout(wheelidled, wheelDelay);
      g.zoom(
        "mouse",
        constrain(
          translate(scale(t, k2), g.mouse[0], g.mouse[1]),
          g.extent,
          translateExtent,
        ),
      );
      function wheelidled() {
        g.wheel = null;
        g.end();
      }
    }
    function mousedowned(event, ...args) {
      if (touchending || !filter2.apply(this, arguments)) return;
      var currentTarget = event.currentTarget,
        g = gesture(this, args, true).event(event),
        v = select(event.view)
          .on("mousemove.zoom", mousemoved, true)
          .on("mouseup.zoom", mouseupped, true),
        p = pointer(event, currentTarget),
        x0 = event.clientX,
        y0 = event.clientY;
      nodrag(event.view);
      nopropagation(event);
      g.mouse = [p, this.__zoom.invert(p)];
      interrupt(this);
      g.start();
      function mousemoved(event2) {
        noevent2(event2);
        if (!g.moved) {
          var dx = event2.clientX - x0,
            dy = event2.clientY - y0;
          g.moved = dx * dx + dy * dy > clickDistance2;
        }
        g.event(event2).zoom(
          "mouse",
          constrain(
            translate(
              g.that.__zoom,
              (g.mouse[0] = pointer(event2, currentTarget)),
              g.mouse[1],
            ),
            g.extent,
            translateExtent,
          ),
        );
      }
      function mouseupped(event2) {
        v.on("mousemove.zoom mouseup.zoom", null);
        yesdrag(event2.view, g.moved);
        noevent2(event2);
        g.event(event2).end();
      }
    }
    function dblclicked(event, ...args) {
      if (!filter2.apply(this, arguments)) return;
      var t02 = this.__zoom,
        p0 = pointer(
          event.changedTouches ? event.changedTouches[0] : event,
          this,
        ),
        p1 = t02.invert(p0),
        k1 = t02.k * (event.shiftKey ? 0.5 : 2),
        t12 = constrain(
          translate(scale(t02, k1), p0, p1),
          extent.apply(this, args),
          translateExtent,
        );
      noevent2(event);
      if (duration > 0)
        select(this)
          .transition()
          .duration(duration)
          .call(schedule2, t12, p0, event);
      else select(this).call(zoom3.transform, t12, p0, event);
    }
    function touchstarted(event, ...args) {
      if (!filter2.apply(this, arguments)) return;
      var touches = event.touches,
        n = touches.length,
        g = gesture(this, args, event.changedTouches.length === n).event(event),
        started,
        i,
        t,
        p;
      nopropagation(event);
      for (i = 0; i < n; ++i) {
        ((t = touches[i]), (p = pointer(t, this)));
        p = [p, this.__zoom.invert(p), t.identifier];
        if (!g.touch0)
          ((g.touch0 = p), (started = true), (g.taps = 1 + !!touchstarting));
        else if (!g.touch1 && g.touch0[2] !== p[2])
          ((g.touch1 = p), (g.taps = 0));
      }
      if (touchstarting) touchstarting = clearTimeout(touchstarting);
      if (started) {
        if (g.taps < 2)
          ((touchfirst = p[0]),
            (touchstarting = setTimeout(function () {
              touchstarting = null;
            }, touchDelay)));
        interrupt(this);
        g.start();
      }
    }
    function touchmoved(event, ...args) {
      if (!this.__zooming) return;
      var g = gesture(this, args).event(event),
        touches = event.changedTouches,
        n = touches.length,
        i,
        t,
        p,
        l;
      noevent2(event);
      for (i = 0; i < n; ++i) {
        ((t = touches[i]), (p = pointer(t, this)));
        if (g.touch0 && g.touch0[2] === t.identifier) g.touch0[0] = p;
        else if (g.touch1 && g.touch1[2] === t.identifier) g.touch1[0] = p;
      }
      t = g.that.__zoom;
      if (g.touch1) {
        var p0 = g.touch0[0],
          l0 = g.touch0[1],
          p1 = g.touch1[0],
          l1 = g.touch1[1],
          dp = (dp = p1[0] - p0[0]) * dp + (dp = p1[1] - p0[1]) * dp,
          dl = (dl = l1[0] - l0[0]) * dl + (dl = l1[1] - l0[1]) * dl;
        t = scale(t, Math.sqrt(dp / dl));
        p = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
        l = [(l0[0] + l1[0]) / 2, (l0[1] + l1[1]) / 2];
      } else if (g.touch0) ((p = g.touch0[0]), (l = g.touch0[1]));
      else return;
      g.zoom("touch", constrain(translate(t, p, l), g.extent, translateExtent));
    }
    function touchended(event, ...args) {
      if (!this.__zooming) return;
      var g = gesture(this, args).event(event),
        touches = event.changedTouches,
        n = touches.length,
        i,
        t;
      nopropagation(event);
      if (touchending) clearTimeout(touchending);
      touchending = setTimeout(function () {
        touchending = null;
      }, touchDelay);
      for (i = 0; i < n; ++i) {
        t = touches[i];
        if (g.touch0 && g.touch0[2] === t.identifier) delete g.touch0;
        else if (g.touch1 && g.touch1[2] === t.identifier) delete g.touch1;
      }
      if (g.touch1 && !g.touch0) ((g.touch0 = g.touch1), delete g.touch1);
      if (g.touch0) g.touch0[1] = this.__zoom.invert(g.touch0[0]);
      else {
        g.end();
        if (g.taps === 2) {
          t = pointer(t, this);
          if (
            Math.hypot(touchfirst[0] - t[0], touchfirst[1] - t[1]) < tapDistance
          ) {
            var p = select(this).on("dblclick.zoom");
            if (p) p.apply(this, arguments);
          }
        }
      }
    }
    zoom3.wheelDelta = function (_) {
      return arguments.length
        ? ((wheelDelta = typeof _ === "function" ? _ : constant4(+_)), zoom3)
        : wheelDelta;
    };
    zoom3.filter = function (_) {
      return arguments.length
        ? ((filter2 = typeof _ === "function" ? _ : constant4(!!_)), zoom3)
        : filter2;
    };
    zoom3.touchable = function (_) {
      return arguments.length
        ? ((touchable = typeof _ === "function" ? _ : constant4(!!_)), zoom3)
        : touchable;
    };
    zoom3.extent = function (_) {
      return arguments.length
        ? ((extent =
            typeof _ === "function"
              ? _
              : constant4([
                  [+_[0][0], +_[0][1]],
                  [+_[1][0], +_[1][1]],
                ])),
          zoom3)
        : extent;
    };
    zoom3.scaleExtent = function (_) {
      return arguments.length
        ? ((scaleExtent[0] = +_[0]), (scaleExtent[1] = +_[1]), zoom3)
        : [scaleExtent[0], scaleExtent[1]];
    };
    zoom3.translateExtent = function (_) {
      return arguments.length
        ? ((translateExtent[0][0] = +_[0][0]),
          (translateExtent[1][0] = +_[1][0]),
          (translateExtent[0][1] = +_[0][1]),
          (translateExtent[1][1] = +_[1][1]),
          zoom3)
        : [
            [translateExtent[0][0], translateExtent[0][1]],
            [translateExtent[1][0], translateExtent[1][1]],
          ];
    };
    zoom3.constrain = function (_) {
      return arguments.length ? ((constrain = _), zoom3) : constrain;
    };
    zoom3.duration = function (_) {
      return arguments.length ? ((duration = +_), zoom3) : duration;
    };
    zoom3.interpolate = function (_) {
      return arguments.length ? ((interpolate2 = _), zoom3) : interpolate2;
    };
    zoom3.on = function () {
      var value = listeners.on.apply(listeners, arguments);
      return value === listeners ? zoom3 : value;
    };
    zoom3.clickDistance = function (_) {
      return arguments.length
        ? ((clickDistance2 = (_ = +_) * _), zoom3)
        : Math.sqrt(clickDistance2);
    };
    zoom3.tapDistance = function (_) {
      return arguments.length ? ((tapDistance = +_), zoom3) : tapDistance;
    };
    return zoom3;
  }
  return __toCommonJS(entry_exports);
})();
