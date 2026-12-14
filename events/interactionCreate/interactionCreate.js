const { Events } = require("discord.js");
const { executeCommand } = require("../../utils/commandRunner");

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isChatInputCommand()) return;

    const command = interaction.client.commands.get(interaction.commandName);

    if (!command) {
      console.error(
        `[❌] No command matching ${interaction.commandName} was found.`,
      );
      return interaction.reply("No command matching this name was found.");
    }
    await executeCommand(command, interaction);
  },
};
