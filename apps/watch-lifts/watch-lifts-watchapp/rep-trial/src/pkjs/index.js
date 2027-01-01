/* oxlint-disable no-console, typescript/no-unsafe-assignment -- plain ES5 run as it is by the phone; what it prints is what it is for */
// The phone's side of the trial: keeps each recorded set in localStorage and
// prints it to the log, where tools/read-log.ts makes a file of it. Every set
// kept is printed again whenever the watchapp starts, so sets recorded away from
// a computer can be collected later. Nothing leaves the phone any other way.
//
// PebbleKit JS runs on ES5. A set is printed as one REPTRIAL-SET line of JSON,
// then REPTRIAL-DATA lines: the set's id, the line's place and hex.

var KEY = 'recorded-set-'
var HEX_PER_LINE = 480

var current = null

function hex(bytes, from) {
  var text = ''
  for (var i = from; i < bytes.length; i++) {
    text += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16)
  }
  return text
}

function u16(bytes, at) {
  return bytes[at] + bytes[at + 1] * 256
}

function u32(bytes, at) {
  return u16(bytes, at) + u16(bytes, at + 2) * 65536
}

function print(set) {
  var header = {}
  for (var name in set) {
    if (name !== 'samples') {
      header[name] = set[name]
    }
  }
  console.log('REPTRIAL-SET ' + JSON.stringify(header))
  for (var at = 0; at < set.samples.length; at += HEX_PER_LINE) {
    console.log(
      'REPTRIAL-DATA ' +
        set.startedAt +
        ' ' +
        at / HEX_PER_LINE +
        ' ' +
        set.samples.substr(at, HEX_PER_LINE)
    )
  }
}

// The SDK emulator puts a byte array under the key's number and not its name.
function bytesOf(payload, name, number) {
  var value = payload[name]
  if (value && value.length) {
    return value
  }
  value = payload[number]
  return value && value.length ? value : null
}

Pebble.addEventListener('ready', function () {
  for (var i = 0; i < localStorage.length; i++) {
    var key = localStorage.key(i)
    if (key && key.indexOf(KEY) === 0) {
      print(JSON.parse(localStorage.getItem(key)))
    }
  }
  console.log('REPTRIAL-READY')
})

Pebble.addEventListener('appmessage', function (event) {
  var header = bytesOf(event.payload, 'RecordedSet', 10000)
  if (header) {
    current = {
      startedAt: u32(header, 4),
      lift: header[1],
      repsDone: header[2],
      repsCounted: header[3],
      elapsedMs: u32(header, 8),
      sampleCount: u16(header, 12),
      gapCount: u16(header, 14),
      longestGapMs: u16(header, 16),
      samples: '',
    }
    return
  }
  var piece = bytesOf(event.payload, 'Samples', 10001)
  // A piece sent again after its answer was lost is already here.
  if (!piece || !current || u16(piece, 0) * 12 !== current.samples.length) {
    return
  }
  current.samples += hex(piece, 2)
  if (current.samples.length === current.sampleCount * 12) {
    localStorage.setItem(KEY + current.startedAt, JSON.stringify(current))
    print(current)
    current = null
  }
})
