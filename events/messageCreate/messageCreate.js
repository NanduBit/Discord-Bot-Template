const { Events } = require("discord.js");
const config = require("../../config");
const { executeCommand } = require("../../utils/commandRunner");
const { parsePrefixInvocation } = require("../../utils/prefix");

module.exports = {
  name: Events.MessageCreate,
  once: false,
  async execute(message) {
    if (message.author.bot || !message.content?.startsWith(config.prefix)) return;

    const invocation = await parsePrefixInvocation(
      message,
      message.client.commands,
      config.prefix,
    );
    if (!invocation) return;

    if (invocation.error) {
      const sent = await message.reply({
        content: `${invocation.error}\nUsage: ${invocation.usage}`,
      });
      setTimeout(() => sent.delete().catch(() => {}), 5000);
      return;
    }

    await executeCommand(invocation.command, invocation.context);
  },
};
