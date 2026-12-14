const { normalizeReplyPayload } = require("./commandRunner");

const OPTION_TYPES = {
  SUBCOMMAND: 1,
  SUBCOMMAND_GROUP: 2,
  STRING: 3,
  INTEGER: 4,
  BOOLEAN: 5,
  USER: 6,
  CHANNEL: 7,
  ROLE: 8,
  MENTIONABLE: 9,
  NUMBER: 10,
  ATTACHMENT: 11,
};

function normalizeCommandName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function resolveCommand(commands, rawName) {
  if (!rawName) return null;
  const exact = commands.get(rawName);
  if (exact) return exact;
  const normalized = normalizeCommandName(rawName);
  for (const command of commands.values()) {
    const name = command.data.name;
    if (normalizeCommandName(name) === normalized) return command;
    if ((command.aliases ?? []).some((alias) => normalizeCommandName(alias) === normalized)) {
      return command;
    }
  }
  return null;
}

function tokenizeArguments(input) {
  const tokens = [];
  const matcher = /"([^"]*)"|'([^']*)'|[^\s]+/g;
  for (const match of input.matchAll(matcher)) {
    tokens.push(match[1] ?? match[2] ?? match[0]);
  }
  return tokens;
}

function extractSnowflake(token, pattern) {
  return token?.match(pattern)?.[1] ?? null;
}

async function resolveUser(token, message) {
  const id = extractSnowflake(token, /^<@!?([0-9]+)>$/) ?? (/^[0-9]+$/.test(token) ? token : null);
  if (!id) return null;
  return message.mentions.users.get(id) ??
    message.client.users.cache.get(id) ??
    message.client.users.fetch(id).catch(() => null);
}

async function resolveChannel(token, message) {
  const id = extractSnowflake(token, /^<#([0-9]+)>$/) ?? (/^[0-9]+$/.test(token) ? token : null);
  if (!id) return null;
  return message.guild?.channels.cache.get(id) ??
    message.client.channels.cache.get(id) ??
    message.client.channels.fetch(id).catch(() => null);
}

function resolveRole(token, message) {
  const id = extractSnowflake(token, /^<@&([0-9]+)>$/) ?? (/^[0-9]+$/.test(token) ? token : null);
  return id ? message.guild?.roles.cache.get(id) ?? null : null;
}

async function resolveOptionValue(option, token, message) {
  if (token === undefined) return undefined;
  switch (option.type) {
    case OPTION_TYPES.STRING:
      return token;
    case OPTION_TYPES.INTEGER: {
      const value = Number.parseInt(token, 10);
      return Number.isNaN(value) ? undefined : value;
    }
    case OPTION_TYPES.NUMBER: {
      const value = Number(token);
      return Number.isNaN(value) ? undefined : value;
    }
    case OPTION_TYPES.BOOLEAN: {
      const value = token.toLowerCase();
      if (["true", "yes", "1", "on"].includes(value)) return true;
      if (["false", "no", "0", "off"].includes(value)) return false;
      return undefined;
    }
    case OPTION_TYPES.USER:
      return resolveUser(token, message);
    case OPTION_TYPES.CHANNEL:
      return resolveChannel(token, message);
    case OPTION_TYPES.ROLE:
      return resolveRole(token, message);
    case OPTION_TYPES.MENTIONABLE:
      return (await resolveUser(token, message)) ?? resolveRole(token, message);
    default:
      return token;
  }
}

function buildUsage(commandName, options, prefix) {
  if (!options?.length) return `${prefix}${commandName}`;
  const subcommands = options.filter((option) =>
    [OPTION_TYPES.SUBCOMMAND, OPTION_TYPES.SUBCOMMAND_GROUP].includes(option.type),
  );
  if (subcommands.length) {
    return `${prefix}${commandName} <${subcommands.map((option) => option.name).join("|")}>`;
  }
  const parts = options.map((option) =>
    option.required ? `<${option.name}>` : `[${option.name}]`,
  );
  return `${prefix}${commandName} ${parts.join(" ")}`;
}

async function parsePrefixInvocation(message, commands, prefix) {
  const content = message.content.slice(prefix.length).trim();
  if (!content) return null;
  const tokens = tokenizeArguments(content);
  const commandName = tokens.shift();
  const command = resolveCommand(commands, commandName);
  if (!command) return null;

  const definition = command.data.toJSON();
  const topLevelOptions = definition.options ?? [];
  const values = {};
  let remaining = tokens;
  let activeOptions = topLevelOptions;

  const subcommandGroups = topLevelOptions.filter((option) => option.type === OPTION_TYPES.SUBCOMMAND_GROUP);
  const subcommands = topLevelOptions.filter((option) => option.type === OPTION_TYPES.SUBCOMMAND);

  if (subcommandGroups.length) {
    const groupToken = remaining.shift();
    const group = subcommandGroups.find((option) => option.name === groupToken);
    if (!group) {
      return { command, error: `Invalid subcommand group for \`${commandName}\`.`, usage: buildUsage(definition.name, topLevelOptions, prefix) };
    }
    values.subcommandGroup = group.name;
    const subcommandToken = remaining.shift();
    const subcommand = (group.options ?? []).find((option) => option.name === subcommandToken);
    if (!subcommand) {
      return { command, error: `Invalid subcommand for \`${commandName}\`.`, usage: buildUsage(definition.name, topLevelOptions, prefix) };
    }
    values.subcommand = subcommand.name;
    activeOptions = subcommand.options ?? [];
  } else if (subcommands.length) {
    const subcommandToken = remaining.shift();
    const subcommand = subcommands.find((option) => option.name === subcommandToken);
    if (!subcommand) {
      return { command, error: `Invalid subcommand for \`${commandName}\`.`, usage: buildUsage(definition.name, topLevelOptions, prefix) };
    }
    values.subcommand = subcommand.name;
    activeOptions = subcommand.options ?? [];
  }

  for (let index = 0; index < activeOptions.length; index += 1) {
    const option = activeOptions[index];
    if (!remaining.length) {
      if (option.required) {
        return { command, error: `Missing required option \`${option.name}\` for \`${commandName}\`.`, usage: buildUsage(definition.name, topLevelOptions, prefix) };
      }
      values[option.name] = undefined;
      continue;
    }
    const shouldJoin = index === activeOptions.length - 1 && option.type === OPTION_TYPES.STRING;
    const rawToken = shouldJoin ? remaining.join(" ") : remaining.shift();
    if (shouldJoin) remaining = [];
    const value = await resolveOptionValue(option, rawToken, message);
    if (value === undefined) {
      return { command, error: `Invalid value for \`${option.name}\` in \`${commandName}\`.`, usage: buildUsage(definition.name, topLevelOptions, prefix) };
    }
    values[option.name] = value;
  }

  if (remaining.length) {
    return { command, error: `Too many arguments for \`${commandName}\`.`, usage: buildUsage(definition.name, topLevelOptions, prefix) };
  }

  const state = { replied: false, deferred: false, lastReply: null };
  const options = {
    getSubcommand: (required = false) => values.subcommand ?? (required ? (() => { throw new Error("Missing subcommand"); })() : undefined),
    getSubcommandGroup: (required = false) => values.subcommandGroup ?? (required ? (() => { throw new Error("Missing subcommand group"); })() : undefined),
    getString: (name) => typeof values[name] === "string" ? values[name] : undefined,
    getNumber: (name) => typeof values[name] === "number" ? values[name] : undefined,
    getInteger: (name) => Number.isInteger(values[name]) ? values[name] : undefined,
    getBoolean: (name) => typeof values[name] === "boolean" ? values[name] : undefined,
    getUser: (name) => values[name] ?? undefined,
    getChannel: (name) => values[name] ?? undefined,
    getRole: (name) => values[name] ?? undefined,
    getMentionable: (name) => values[name] ?? undefined,
    getAttachment: () => undefined,
  };

  const context = {
    client: message.client,
    channel: message.channel,
    guild: message.guild,
    member: message.member,
    user: message.author,
    createdTimestamp: message.createdTimestamp,
    commandName: definition.name,
    options,
    get replied() { return state.replied; },
    get deferred() { return state.deferred; },
    async reply(payload) {
      const sent = await message.reply(normalizeReplyPayload(payload));
      state.replied = true;
      state.lastReply = sent;
      return sent;
    },
    async deferReply() {
      state.deferred = true;
      await message.channel.sendTyping().catch(() => {});
      return undefined;
    },
    async editReply(payload) {
      const normalized = normalizeReplyPayload(payload);
      if (state.lastReply?.edit) {
        state.lastReply = await state.lastReply.edit(normalized);
      } else {
        state.lastReply = await message.reply(normalized);
      }
      state.replied = true;
      return state.lastReply;
    },
    async followUp(payload) {
      return context.reply(payload);
    },
    async fetchReply() {
      return state.lastReply ?? { createdTimestamp: message.createdTimestamp };
    },
  };

  return { command, context, usage: buildUsage(definition.name, topLevelOptions, prefix) };
}

module.exports = { buildUsage, parsePrefixInvocation, resolveCommand, tokenizeArguments };
