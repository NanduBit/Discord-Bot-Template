const { Collection, MessageFlags } = require("discord.js");

function normalizeReplyPayload(payload) {
  if (typeof payload === "string") return { content: payload };
  if (!payload) return {};
  const normalized = { ...payload };
  delete normalized.empheral;
  if (normalized.ephemeral === true) {
    normalized.flags = MessageFlags.Ephemeral;
    delete normalized.ephemeral;
  }
  return normalized;
}

function hasPermission(source, permissions) {
  if (!permissions?.length) return true;
  if (!source.member?.permissions) return false;
  return permissions.every((permission) => source.member.permissions.has(permission));
}

function botHasPermission(source, permissions) {
  if (!permissions?.length) return true;
  return permissions.every((permission) =>
    source.guild?.members?.me?.permissions?.has(permission),
  );
}

async function executeCommand(command, source) {
  const client = source.client;
  client.cooldowns ??= new Collection();

  if (!hasPermission(source, command.userPermissions)) {
    return source.reply({
      content: "You don't have enough permissions to run this command.",
      flags: MessageFlags.Ephemeral,
    });
  }

  if (!botHasPermission(source, command.botPermissions)) {
    return source.reply({
      content: "I don't have enough permissions to execute this command.",
      flags: MessageFlags.Ephemeral,
    });
  }

  const commandName = command.data.name;
  if (!client.cooldowns.has(commandName)) {
    client.cooldowns.set(commandName, new Collection());
  }

  const timestamps = client.cooldowns.get(commandName);
  const cooldownAmount = (command.cooldown ?? 3) * 1000;
  const userId = source.user.id;
  const now = Date.now();

  if (timestamps.has(userId)) {
    const expirationTime = timestamps.get(userId) + cooldownAmount;
    if (now < expirationTime) {
      const expiredTimestamp = Math.round(expirationTime / 1000);
      return source.reply({
        content: `Please wait, you are on a cooldown for \`${commandName}\`. You can use it again <t:${expiredTimestamp}:R>.`,
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  timestamps.set(userId, now);
  setTimeout(() => timestamps.delete(userId), cooldownAmount);

  try {
    await command.execute(source);
  } catch (error) {
    console.error(`[❌] Error While Executing Command: ${commandName}`, error);
    const payload = {
      content: "There was an error while executing this command!",
      flags: MessageFlags.Ephemeral,
    };
    if (source.replied || source.deferred) {
      await source.followUp(payload);
    } else {
      await source.reply(payload);
    }
  }
}

module.exports = { executeCommand, normalizeReplyPayload };
