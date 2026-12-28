/* Minimal MCP Apps bridge (SEP-1865). No build step, no dependencies.
 *
 * The widget runs in a sandboxed iframe; everything it says to the host is a JSON-RPC 2.0
 * message sent with window.parent.postMessage. This file implements only what these two
 * widgets need: the ui/initialize handshake, host context (theme), tool-input / tool-result
 * notifications, tools/call, display modes and size reporting.
 */
(function () {
  "use strict";

  var MCP_APPS_VERSION = "2026-01-26";
  var host = window.parent;
  var nextId = 1;
  var pending = {};
  var handlers = {};
  var lastSize = "";
  var hostContext = {};
  var contextListeners = [];

  function post(message) {
    host.postMessage(message, "*");
  }

  function request(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      post({ jsonrpc: "2.0", id: id, method: method, params: params || {} });
    });
  }

  function notify(method, params) {
    post({ jsonrpc: "2.0", method: method, params: params || {} });
  }

  function on(method, handler) {
    handlers[method] = handler;
  }

  window.addEventListener("message", function (event) {
    if (event.source !== host) {
      return;
    }
    var message = event.data;
    if (!message || message.jsonrpc !== "2.0") {
      return;
    }
    if (typeof message.method === "string") {
      var handler = handlers[message.method];
      var outcome;
      try {
        outcome = handler ? handler(message.params || {}) : undefined;
      } catch (error) {
        outcome = Promise.reject(error);
      }
      if (message.id !== undefined) {
        Promise.resolve(outcome).then(
          function (value) {
            post({ jsonrpc: "2.0", id: message.id, result: value || {} });
          },
          function (error) {
            post({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: String((error && error.message) || error) } });
          }
        );
      }
      return;
    }
    var entry = pending[message.id];
    if (!entry) {
      return;
    }
    delete pending[message.id];
    if (message.error) {
      entry.reject(new Error(message.error.message || "Request failed"));
    } else {
      entry.resolve(message.result);
    }
  });

  function applyHostContext(context) {
    if (!context) {
      return;
    }
    Object.keys(context).forEach(function (key) {
      hostContext[key] = context[key];
    });
    var root = document.documentElement;
    if (context.theme) {
      root.setAttribute("data-theme", context.theme);
    }
    var variables = context.styles && context.styles.variables;
    if (variables) {
      Object.keys(variables).forEach(function (name) {
        if (variables[name]) {
          root.style.setProperty(name, variables[name]);
        }
      });
    }
    contextListeners.forEach(function (listener) {
      listener(hostContext);
    });
  }

  function reportSize() {
    var height = Math.ceil(document.body.getBoundingClientRect().height);
    var width = Math.ceil(document.body.scrollWidth);
    var key = width + "x" + height;
    if (key === lastSize) {
      return;
    }
    lastSize = key;
    notify("ui/notifications/size-changed", { width: width, height: height });
  }

  function callTool(name, args) {
    return request("tools/call", { name: name, arguments: args || {} });
  }

  function toolData(result) {
    if (!result) {
      return null;
    }
    if (result.structuredContent) {
      return result.structuredContent;
    }
    var block = (result.content || []).filter(function (item) {
      return item.type === "text";
    })[0];
    if (!block) {
      return null;
    }
    try {
      return JSON.parse(block.text);
    } catch (error) {
      return { message: block.text };
    }
  }

  function toolError(result) {
    var block = ((result && result.content) || []).filter(function (item) {
      return item.type === "text";
    })[0];
    return block ? block.text : "The tool call failed.";
  }

  function init(appInfo) {
    on("ui/notifications/host-context-changed", applyHostContext);
    on("ui/resource-teardown", function () {
      return {};
    });
    on("ping", function () {
      return {};
    });
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(reportSize).observe(document.body);
    }
    return request("ui/initialize", {
      protocolVersion: MCP_APPS_VERSION,
      appInfo: appInfo,
      appCapabilities: {}
    }).then(function (result) {
      applyHostContext(result && result.hostContext);
      notify("ui/notifications/initialized");
      reportSize();
      return result;
    });
  }

  window.ContosoApp = {
    init: init,
    on: on,
    notify: notify,
    request: request,
    callTool: callTool,
    toolData: toolData,
    toolError: toolError,
    reportSize: reportSize,
    hostContext: function () {
      return hostContext;
    },
    onHostContext: function (listener) {
      contextListeners.push(listener);
    },
    requestDisplayMode: function (mode) {
      return request("ui/request-display-mode", { mode: mode });
    }
  };
})();
