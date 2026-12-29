/**
 * The ways out of a program that its language brings along: the browser, Node and the functions of PHP. Data
 * and no rules; `exits.test.ts` has an example for every line and fails when one is missing. `fetch`, curl and
 * packages have places of their own (`apis.ts`, `services.ts`).
 *
 * Sources: the Web APIs at developer.mozilla.org, the documentation of Node at nodejs.org/api and the manual
 * of PHP at php.net.
 */

/** Objects of a browser that keep a connection: what is written to them leaves. The address comes first. */
export const SOCKETS: Readonly<Record<string, RegExp | undefined>> = {
  WebSocket: /^send$/,
  XMLHttpRequest: /^(?:open|send|setRequestHeader)$/,
  RTCDataChannel: /^send$/,
  EventSource: /^$/,
  WebTransport: /^$/,
};

/**
 * Packages that give such a connection, for Node and for a page: the export `makes` it, constructed or
 * called with the address first, and it behaves like `as`, an object of `SOCKETS` or of `PACKAGE_SOCKETS`.
 * Sources: the README of each package at npmjs.com.
 */
export const SOCKET_PACKAGES: Readonly<Record<string, { makes: RegExp; as: string } | undefined>> =
  {
    ws: { makes: /^(?:default|WebSocket)$/, as: 'WebSocket' },
    'isomorphic-ws': { makes: /^(?:default|WebSocket)$/, as: 'WebSocket' },
    'reconnecting-websocket': { makes: /^default$/, as: 'WebSocket' },
    partysocket: { makes: /^(?:default|WebSocket)$/, as: 'WebSocket' },
    'socket.io-client': { makes: /^(?:default|io|connect|Manager)$/, as: 'socket.io' },
  };
/**
 * What such an object of a package sends with. No type of the code is called like this, so a socket that
 * a server of socket.io hands over (`client: Socket`, the browser of the visitor) is none of them.
 */
export const PACKAGE_SOCKETS: Readonly<Record<string, RegExp | undefined>> = {
  'socket.io': /^(?:emit|emitWithAck|send)$/,
};

/** Calls of a browser, without `window.` before them. The number is the argument with the address. */
export const BROWSER_CALLS: Readonly<Record<string, number | undefined>> = {
  open: 0,
  'location.assign': 0,
  'location.replace': 0,
  'navigator.share': -1,
  'dataLayer.push': -1,
  '_paq.push': -1,
  '$.post': 0,
  '$.get': 0,
  '$.getJSON': 0,
  '$.ajax': 0,
};
/** Another window gets it, and with `'*'` whoever is in it. */
export const WINDOWS = /(?:^|\.)(?:window|parent|opener|top|self|frames|contentWindow|source)$/;

/** `x.src = …`, `form.action = …`, `location.href = …`: the browser goes there by itself. */
export const ADDRESS_PROPS: ReadonlySet<string> = new Set(
  'src srcset href action formAction location poster ping'.split(' '),
);

/** Our own name for such a place in JSX, which is no call in the code. */
export const OPENED = '\u0000opened';

/** Modules of Node: what opens a way, and whether the call itself sends (`now`) or gives a stream. */
export const NODE_EXITS: Readonly<
  Record<string, { opens: RegExp; isNow?: RegExp | undefined } | undefined>
> = {
  http: { opens: /^(?:request|get)$/ },
  https: { opens: /^(?:request|get)$/ },
  http2: { opens: /^(?:connect|request)$/ },
  net: { opens: /^(?:connect|createConnection|Socket)$/ },
  tls: { opens: /^connect$/ },
  dgram: { opens: /^createSocket$/ },
  child_process: {
    opens: /^(?:exec|execFile|spawn|fork)(?:Sync)?$/,
    isNow: /^(?:exec|execFile|spawn|fork)(?:Sync)?$/,
  },
  // the package `execa`: the same as `child_process`, with the command as a text or as words
  execa: {
    opens: /^(?:execa|execaSync|execaCommand|execaCommandSync)$/,
    isNow: /^(?:execa|execaSync|execaCommand|execaCommandSync)$/,
  },
  dns: { opens: /^(?:lookup|resolve\w*|reverse)$/, isNow: /^(?:lookup|resolve\w*|reverse)$/ },
};
/** What writes to such a stream. */
export const STREAM_WRITES = /^(?:write|end|send|request)$/;

/** Functions of PHP that open an address when they are given one; with a path they read a file. */
export const PHP_OPENS: ReadonlySet<string> = new Set(
  (
    'file_get_contents fopen file readfile copy get_headers get_meta_tags getimagesize ' +
    'simplexml_load_file imagecreatefromjpeg imagecreatefrompng imagecreatefromwebp imagecreatefromgif ' +
    'imagecreatefrombmp imagecreatefromavif md5_file sha1_file hash_file parse_ini_file exif_read_data ' +
    'highlight_file show_source download_url media_sideload_image'
  ).split(' '),
);
/** The same as classes, `new SplFileObject($url)`, with the one that redirects, and as methods of a document or a reader. */
export const PHP_OPENING_CLASSES: ReadonlySet<string> = new Set(
  'splfileobject imagick redirectresponse'.split(' '),
);
export const PHP_OPENING_METHODS: Readonly<Record<string, RegExp | undefined>> = {
  domdocument: /^(?:load|loadHTMLFile)$/,
  xmlreader: /^open$/,
};
/** Functions of PHP that send the browser of a visitor to an address. */
export const PHP_REDIRECTS: ReadonlySet<string> = new Set(
  'wp_redirect redirect redirect_to'.split(' '),
);
/** Functions of PHP that give a connection; `fwrite` to it leaves the program. */
export const PHP_SOCKETS: ReadonlySet<string> = new Set(
  'fsockopen pfsockopen stream_socket_client popen'.split(' '),
);
/** Functions of PHP that send what they are given. */
export const PHP_SENDS: ReadonlySet<string> = new Set(
  (
    'stream_socket_sendto socket_write socket_send socket_sendto ftp_put ftp_fput ftp_nb_put ' +
    'exec shell_exec system passthru proc_open gethostbyname dns_get_record'
  ).split(' '),
);
/** Mail, without the first argument: that is whom it is for. */
export const PHP_MAILS: ReadonlySet<string> = new Set(
  'mail wp_mail mb_send_mail imap_mail'.split(' '),
);

/** A name that says it holds an address, for a function that opens files as well. */
export const SAYS_ADDRESS = /url|uri|endpoint|host|api|adres|domain|domena/i;

/**
 * Methods that change something inside of the program. Any other function that nobody knows and that is called
 * for its effect with a field of a person is asked about by its name.
 */
export const INSIDE =
  /^(?:push|unshift|add|append|prepend|set|delete|remove|clear|has|get|map|filter|forEach|reduce|some|every|find\w*|includes|indexOf|join|concat|sort|splice|slice|fill|resolve|reject|next|done|cb|callback|then|catch|finally|on|once|off|bind|call|apply|render|mount|replace|test|match|save|insert|update|create|upsert|query|execute|prepare|run|all|setItem|set[A-Z]\w*|use[A-Z]\w*|json|status|redirect|log|debug|info|warn|error|trace)$/;
