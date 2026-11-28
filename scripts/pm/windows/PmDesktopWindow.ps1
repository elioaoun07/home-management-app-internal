# R142: the Command Center panel's window. PmDesktop.ps1 wires it to the
# controller; tests render it off-screen. No commands run from this file.

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

$script:PmPanelXaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="ERA PM Command Center" Width="620" SizeToContent="Height"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        ResizeMode="CanMinimize" WindowStartupLocation="CenterScreen"
        FontFamily="Segoe UI Variable Text, Segoe UI" UseLayoutRounding="True" SnapsToDevicePixels="True">
  <Window.Resources>
    <SolidColorBrush x:Key="Ink" Color="#E8F0FB"/>
    <SolidColorBrush x:Key="Soft" Color="#93A7C4"/>
    <SolidColorBrush x:Key="Muted" Color="#5C7091"/>
    <FontFamily x:Key="Icons">Segoe Fluent Icons, Segoe MDL2 Assets</FontFamily>
    <FontFamily x:Key="Mono">Cascadia Mono, Consolas</FontFamily>
    <FontFamily x:Key="Display">Segoe UI Variable Display, Segoe UI</FontFamily>

    <Style x:Key="Pill" TargetType="Button">
      <Setter Property="Foreground" Value="#DCE7F7"/>
      <Setter Property="Background" Value="#131F38"/>
      <Setter Property="BorderBrush" Value="#22345A"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Padding" Value="14,11"/>
      <Setter Property="Margin" Value="5,0"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="FontSize" Value="13"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Grid>
              <Border x:Name="Chrome" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}"
                      BorderThickness="{TemplateBinding BorderThickness}" CornerRadius="11"/>
              <Border x:Name="Sheen" CornerRadius="11" Background="#FFFFFF" Opacity="0" IsHitTestVisible="False"/>
              <ContentPresenter Margin="{TemplateBinding Padding}" HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Grid>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="Sheen" Property="Opacity" Value="0.07"/>
                <Setter TargetName="Chrome" Property="BorderBrush" Value="#38BDF8"/>
              </Trigger>
              <Trigger Property="IsPressed" Value="True">
                <Setter TargetName="Sheen" Property="Opacity" Value="0.02"/>
              </Trigger>
              <Trigger Property="IsKeyboardFocused" Value="True">
                <Setter TargetName="Chrome" Property="BorderBrush" Value="#7DD3FC"/>
              </Trigger>
              <Trigger Property="IsEnabled" Value="False">
                <Setter Property="Opacity" Value="0.38"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Primary" TargetType="Button" BasedOn="{StaticResource Pill}">
      <Setter Property="Foreground" Value="#03101F"/>
      <Setter Property="BorderBrush" Value="#7DD3FC"/>
      <Setter Property="Background">
        <Setter.Value>
          <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
            <GradientStop Color="#5CCBFA" Offset="0"/>
            <GradientStop Color="#3B82F6" Offset="1"/>
          </LinearGradientBrush>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Mini" TargetType="Button" BasedOn="{StaticResource Pill}">
      <Setter Property="Padding" Value="10,3"/>
      <Setter Property="Margin" Value="0"/>
      <Setter Property="FontSize" Value="11.5"/>
      <Setter Property="Foreground" Value="#FDE68A"/>
      <Setter Property="Background" Value="#2A2410"/>
      <Setter Property="BorderBrush" Value="#8A6A16"/>
    </Style>
    <Style x:Key="Caption" TargetType="Button">
      <Setter Property="Width" Value="40"/>
      <Setter Property="Height" Value="32"/>
      <Setter Property="Foreground" Value="#93A7C4"/>
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="FontFamily" Value="{StaticResource Icons}"/>
      <Setter Property="FontSize" Value="10"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="Chrome" Background="{TemplateBinding Background}" CornerRadius="8">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="Chrome" Property="Background" Value="#1C2B48"/>
                <Setter Property="Foreground" Value="#E8F0FB"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="CloseCaption" TargetType="Button" BasedOn="{StaticResource Caption}">
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="Chrome" Background="{TemplateBinding Background}" CornerRadius="8">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="Chrome" Property="Background" Value="#C42B4B"/>
                <Setter Property="Foreground" Value="#FFFFFF"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Tile" TargetType="Border">
      <Setter Property="Margin" Value="5"/>
      <Setter Property="Padding" Value="15,13"/>
      <Setter Property="CornerRadius" Value="14"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="BorderBrush" Value="#1D2D4C"/>
      <Setter Property="Background">
        <Setter.Value>
          <LinearGradientBrush StartPoint="0,0" EndPoint="0,1">
            <GradientStop Color="#14203A" Offset="0"/>
            <GradientStop Color="#0F192F" Offset="1"/>
          </LinearGradientBrush>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="TileLabel" TargetType="TextBlock">
      <Setter Property="FontSize" Value="10.5"/>
      <Setter Property="FontWeight" Value="Bold"/>
      <Setter Property="Foreground" Value="{StaticResource Muted}"/>
      <Setter Property="VerticalAlignment" Value="Center"/>
    </Style>
    <Style x:Key="TileIcon" TargetType="TextBlock">
      <Setter Property="FontFamily" Value="{StaticResource Icons}"/>
      <Setter Property="FontSize" Value="13"/>
      <Setter Property="Foreground" Value="{StaticResource Muted}"/>
      <Setter Property="Margin" Value="0,0,8,0"/>
      <Setter Property="VerticalAlignment" Value="Center"/>
    </Style>
    <Style x:Key="TileValue" TargetType="TextBlock">
      <Setter Property="FontSize" Value="15.5"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="Foreground" Value="{StaticResource Ink}"/>
      <Setter Property="VerticalAlignment" Value="Center"/>
      <Setter Property="TextTrimming" Value="CharacterEllipsis"/>
    </Style>
    <Style x:Key="TileNote" TargetType="TextBlock">
      <Setter Property="FontSize" Value="11.5"/>
      <Setter Property="Foreground" Value="{StaticResource Soft}"/>
      <Setter Property="Margin" Value="18,5,0,0"/>
      <Setter Property="TextTrimming" Value="CharacterEllipsis"/>
    </Style>
    <Style x:Key="Dot" TargetType="Ellipse">
      <Setter Property="Width" Value="9"/>
      <Setter Property="Height" Value="9"/>
      <Setter Property="Margin" Value="0,0,9,0"/>
      <Setter Property="VerticalAlignment" Value="Center"/>
      <Setter Property="Fill" Value="#475569"/>
    </Style>
  </Window.Resources>

  <Grid Margin="18">
    <!-- Shadow sits behind the card so text keeps ClearType. -->
    <Border CornerRadius="20" Background="#0A1426">
      <Border.Effect><DropShadowEffect BlurRadius="32" ShadowDepth="6" Direction="270" Opacity="0.55" Color="#000000"/></Border.Effect>
    </Border>
    <Border x:Name="CardMask" CornerRadius="20" Background="Black"/>
    <Grid>
      <Grid.OpacityMask><VisualBrush Visual="{Binding ElementName=CardMask}"/></Grid.OpacityMask>
      <Grid.Background>
        <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
          <GradientStop Color="#0D1A33" Offset="0"/>
          <GradientStop Color="#0A1427" Offset="0.55"/>
          <GradientStop Color="#0F1834" Offset="1"/>
        </LinearGradientBrush>
      </Grid.Background>
      <Ellipse Width="420" Height="300" HorizontalAlignment="Left" VerticalAlignment="Top" Margin="-150,-150,0,0" IsHitTestVisible="False">
        <Ellipse.Fill>
          <RadialGradientBrush><GradientStop Color="#403B82F6" Offset="0"/><GradientStop Color="#003B82F6" Offset="1"/></RadialGradientBrush>
        </Ellipse.Fill>
      </Ellipse>
      <Ellipse Width="460" Height="320" HorizontalAlignment="Right" VerticalAlignment="Bottom" Margin="0,0,-170,-170" IsHitTestVisible="False">
        <Ellipse.Fill>
          <RadialGradientBrush><GradientStop Color="#308B5CF6" Offset="0"/><GradientStop Color="#008B5CF6" Offset="1"/></RadialGradientBrush>
        </Ellipse.Fill>
      </Ellipse>
      <Border CornerRadius="20" BorderThickness="1" IsHitTestVisible="False">
        <Border.BorderBrush>
          <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
            <GradientStop Color="#5538BDF8" Offset="0"/>
            <GradientStop Color="#151E3354" Offset="0.5"/>
            <GradientStop Color="#448B5CF6" Offset="1"/>
          </LinearGradientBrush>
        </Border.BorderBrush>
      </Border>

      <StackPanel>
        <!-- Title bar -->
        <Grid x:Name="TitleBar" Background="Transparent" Height="52" Margin="18,6,10,0">
          <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
            <Border Width="26" Height="26" CornerRadius="7" ClipToBounds="True">
              <Border.Background><ImageBrush x:Name="Logo" Stretch="UniformToFill"/></Border.Background>
            </Border>
            <TextBlock Text="ERA PM" Margin="11,0,0,0" FontSize="13.5" FontWeight="Bold" Foreground="{StaticResource Ink}" VerticalAlignment="Center"/>
            <TextBlock Text="Command Center" Margin="7,0,0,0" FontSize="13.5" Foreground="{StaticResource Soft}" VerticalAlignment="Center"/>
          </StackPanel>
          <StackPanel Orientation="Horizontal" HorizontalAlignment="Right" VerticalAlignment="Center">
            <Button x:Name="MinButton" Style="{StaticResource Caption}" Content="&#xE921;" AutomationProperties.Name="Minimize" ToolTip="Minimize"/>
            <Button x:Name="CloseButton" Style="{StaticResource CloseCaption}" Content="&#xE8BB;" AutomationProperties.Name="Close" ToolTip="Close"/>
          </StackPanel>
        </Grid>

        <!-- Hero -->
        <Grid Margin="30,14,30,0">
          <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition/></Grid.ColumnDefinitions>
          <Grid Width="72" Height="72" VerticalAlignment="Center">
            <Ellipse x:Name="OrbHalo" RenderTransformOrigin="0.5,0.5" Opacity="0.6">
              <Ellipse.RenderTransform><ScaleTransform/></Ellipse.RenderTransform>
              <Ellipse.Triggers>
                <EventTrigger RoutedEvent="Loaded">
                  <BeginStoryboard>
                    <Storyboard RepeatBehavior="Forever" AutoReverse="True">
                      <DoubleAnimation Storyboard.TargetProperty="Opacity" From="0.3" To="0.9" Duration="0:0:1.8">
                        <DoubleAnimation.EasingFunction><SineEase EasingMode="EaseInOut"/></DoubleAnimation.EasingFunction>
                      </DoubleAnimation>
                      <DoubleAnimation Storyboard.TargetProperty="(UIElement.RenderTransform).(ScaleTransform.ScaleX)" From="0.78" To="1.08" Duration="0:0:1.8">
                        <DoubleAnimation.EasingFunction><SineEase EasingMode="EaseInOut"/></DoubleAnimation.EasingFunction>
                      </DoubleAnimation>
                      <DoubleAnimation Storyboard.TargetProperty="(UIElement.RenderTransform).(ScaleTransform.ScaleY)" From="0.78" To="1.08" Duration="0:0:1.8">
                        <DoubleAnimation.EasingFunction><SineEase EasingMode="EaseInOut"/></DoubleAnimation.EasingFunction>
                      </DoubleAnimation>
                    </Storyboard>
                  </BeginStoryboard>
                </EventTrigger>
              </Ellipse.Triggers>
            </Ellipse>
            <Ellipse x:Name="OrbRing" Width="44" Height="44" StrokeThickness="1.5" Opacity="0.55"/>
            <Ellipse x:Name="OrbCore" Width="28" Height="28"/>
          </Grid>
          <StackPanel Grid.Column="1" Margin="20,0,0,0" VerticalAlignment="Center">
            <TextBlock x:Name="Headline" Text="Checking" FontFamily="{StaticResource Display}" FontSize="30" FontWeight="SemiBold" Foreground="{StaticResource Ink}"/>
            <TextBlock x:Name="Detail" FontSize="13" Foreground="{StaticResource Soft}" TextWrapping="Wrap" Margin="1,2,0,0"/>
          </StackPanel>
        </Grid>

        <!-- Busy sweep -->
        <Border x:Name="Progress" Height="2" Margin="30,18,30,0" CornerRadius="1" Background="#15233F" ClipToBounds="True" Visibility="Hidden">
          <Rectangle Width="160" HorizontalAlignment="Left">
            <Rectangle.Fill>
              <LinearGradientBrush StartPoint="0,0" EndPoint="1,0">
                <GradientStop Color="#0038BDF8" Offset="0"/>
                <GradientStop Color="#FF38BDF8" Offset="0.55"/>
                <GradientStop Color="#008B5CF6" Offset="1"/>
              </LinearGradientBrush>
            </Rectangle.Fill>
            <Rectangle.RenderTransform><TranslateTransform/></Rectangle.RenderTransform>
            <Rectangle.Triggers>
              <EventTrigger RoutedEvent="Loaded">
                <BeginStoryboard>
                  <Storyboard RepeatBehavior="Forever">
                    <DoubleAnimation Storyboard.TargetProperty="(UIElement.RenderTransform).(TranslateTransform.X)" From="-160" To="560" Duration="0:0:1.15"/>
                  </Storyboard>
                </BeginStoryboard>
              </EventTrigger>
            </Rectangle.Triggers>
          </Rectangle>
        </Border>

        <!-- Tiles -->
        <UniformGrid Columns="3" Margin="25,12,25,0">
          <Border Style="{StaticResource Tile}">
            <StackPanel>
              <StackPanel Orientation="Horizontal" Height="24">
                <TextBlock Style="{StaticResource TileIcon}" Text="&#xE977;"/>
                <TextBlock Style="{StaticResource TileLabel}" Text="SERVER"/>
              </StackPanel>
              <StackPanel Orientation="Horizontal" Margin="0,8,0,0">
                <Ellipse x:Name="ServerDot" Style="{StaticResource Dot}"/>
                <TextBlock x:Name="ServerValue" Style="{StaticResource TileValue}" Text="&#x2014;"/>
              </StackPanel>
              <TextBlock x:Name="ServerNote" Style="{StaticResource TileNote}" Text=" "/>
            </StackPanel>
          </Border>
          <Border Style="{StaticResource Tile}">
            <StackPanel>
              <Grid Height="24">
                <StackPanel Orientation="Horizontal">
                  <TextBlock Style="{StaticResource TileIcon}" Text="&#xE774;"/>
                  <TextBlock Style="{StaticResource TileLabel}" Text="CHROME"/>
                </StackPanel>
                <Button x:Name="ReloadButton" Style="{StaticResource Mini}" Content="Reload" HorizontalAlignment="Right"
                        Visibility="Collapsed" AutomationProperties.Name="Reload older tabs" ToolTip="Reload older tabs"/>
              </Grid>
              <StackPanel Orientation="Horizontal" Margin="0,8,0,0">
                <Ellipse x:Name="ChromeDot" Style="{StaticResource Dot}"/>
                <TextBlock x:Name="ChromeValue" Style="{StaticResource TileValue}" Text="&#x2014;"/>
              </StackPanel>
              <TextBlock x:Name="ChromeNote" Style="{StaticResource TileNote}" Text=" "/>
            </StackPanel>
          </Border>
          <Border Style="{StaticResource Tile}">
            <StackPanel>
              <StackPanel Orientation="Horizontal" Height="24">
                <TextBlock Style="{StaticResource TileIcon}" Text="&#xE8EA;"/>
                <TextBlock Style="{StaticResource TileLabel}" Text="PHONE ACCESS"/>
              </StackPanel>
              <StackPanel Orientation="Horizontal" Margin="0,8,0,0">
                <Ellipse x:Name="PhoneDot" Style="{StaticResource Dot}"/>
                <TextBlock x:Name="PhoneValue" Style="{StaticResource TileValue}" Text="&#x2014;"/>
              </StackPanel>
              <TextBlock x:Name="PhoneNote" Style="{StaticResource TileNote}" Text=" "/>
            </StackPanel>
          </Border>
        </UniformGrid>

        <!-- Actions -->
        <UniformGrid Columns="4" Margin="25,16,25,0">
          <Button x:Name="OpenButton" Style="{StaticResource Primary}" IsDefault="True" AutomationProperties.Name="Open">
            <StackPanel Orientation="Horizontal">
              <TextBlock FontFamily="{StaticResource Icons}" Text="&#xE8A7;" FontSize="13" Margin="0,1,9,0" VerticalAlignment="Center"/>
              <TextBlock Text="Open" VerticalAlignment="Center"/>
            </StackPanel>
          </Button>
          <Button x:Name="RestartButton" Style="{StaticResource Pill}" AutomationProperties.Name="Restart">
            <StackPanel Orientation="Horizontal">
              <TextBlock FontFamily="{StaticResource Icons}" Text="&#xE72C;" FontSize="13" Margin="0,1,9,0" VerticalAlignment="Center"/>
              <TextBlock Text="Restart" VerticalAlignment="Center"/>
            </StackPanel>
          </Button>
          <Button x:Name="RebuildButton" Style="{StaticResource Pill}" AutomationProperties.Name="Rebuild and restart" ToolTip="Rebuild + restart">
            <StackPanel Orientation="Horizontal">
              <TextBlock FontFamily="{StaticResource Icons}" Text="&#xE90F;" FontSize="13" Margin="0,1,9,0" VerticalAlignment="Center"/>
              <TextBlock Text="Rebuild" VerticalAlignment="Center"/>
            </StackPanel>
          </Button>
          <Button x:Name="LogButton" Style="{StaticResource Pill}" AutomationProperties.Name="View log">
            <StackPanel Orientation="Horizontal">
              <TextBlock FontFamily="{StaticResource Icons}" Text="&#xE8A5;" FontSize="13" Margin="0,1,9,0" VerticalAlignment="Center"/>
              <TextBlock Text="Log" VerticalAlignment="Center"/>
            </StackPanel>
          </Button>
        </UniformGrid>

        <!-- Footer -->
        <Grid Margin="30,18,30,20">
          <Button x:Name="FolderButton" Cursor="Hand" HorizontalAlignment="Left" AutomationProperties.Name="Open folder" ToolTip="Open folder">
            <Button.Template>
              <ControlTemplate TargetType="Button">
                <StackPanel x:Name="Row" Orientation="Horizontal" Background="Transparent" Opacity="0.75">
                  <TextBlock FontFamily="{StaticResource Icons}" Text="&#xE838;" FontSize="12" Foreground="{StaticResource Muted}" Margin="0,1,8,0" VerticalAlignment="Center"/>
                  <TextBlock x:Name="RepoPath" Text="{TemplateBinding Content}" FontFamily="{StaticResource Mono}" FontSize="11.5" Foreground="{StaticResource Muted}" VerticalAlignment="Center"/>
                </StackPanel>
                <ControlTemplate.Triggers>
                  <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="Row" Property="Opacity" Value="1"/></Trigger>
                </ControlTemplate.Triggers>
              </ControlTemplate>
            </Button.Template>
          </Button>
          <TextBlock x:Name="BuildTag" HorizontalAlignment="Right" VerticalAlignment="Center" FontFamily="{StaticResource Mono}" FontSize="11" Foreground="{StaticResource Muted}"/>
        </Grid>
      </StackPanel>
    </Grid>
  </Grid>
</Window>
'@

$script:PmPanelNames = @(
    'TitleBar', 'Logo', 'MinButton', 'CloseButton', 'OrbHalo', 'OrbRing', 'OrbCore', 'Headline', 'Detail', 'Progress',
    'ServerDot', 'ServerValue', 'ServerNote', 'ChromeDot', 'ChromeValue', 'ChromeNote', 'ReloadButton',
    'PhoneDot', 'PhoneValue', 'PhoneNote', 'OpenButton', 'RestartButton', 'RebuildButton', 'LogButton',
    'FolderButton', 'BuildTag'
)

$script:PmTone = @{
    good = '#34D399'; info = '#38BDF8'; warn = '#FBBF24'; bad = '#FB7185'; idle = '#64748B'
}

function ConvertTo-PmBrush([string] $hex) {
    $brush = New-Object Windows.Media.SolidColorBrush ([Windows.Media.ColorConverter]::ConvertFromString($hex))
    $brush.Freeze()
    return $brush
}

function Get-PmColor([string] $hex, [byte] $alpha = 255) {
    $color = [Windows.Media.ColorConverter]::ConvertFromString($hex)
    $color.A = $alpha
    return $color
}

function New-PmPanel([string] $Repo) {
    $window = [Windows.Markup.XamlReader]::Parse($script:PmPanelXaml)
    $ui = [ordered]@{ Window = $window }
    foreach ($name in $script:PmPanelNames) { $ui[$name] = $window.FindName($name) }
    $ui = [pscustomobject]$ui
    $ui.FolderButton.Content = $Repo
    $logo = Join-Path $Repo 'scripts\pm\assets\pm-192.png'
    if (Test-Path -LiteralPath $logo -PathType Leaf) {
        try {
            $image = New-Object Windows.Media.Imaging.BitmapImage
            $image.BeginInit()
            $image.CacheOption = 'OnLoad'
            $image.UriSource = New-Object Uri($logo)
            $image.EndInit()
            $ui.Logo.ImageSource = $image
        } catch { }
    }
    $icon = Join-Path $Repo 'public\favicon.ico'
    if (Test-Path -LiteralPath $icon -PathType Leaf) {
        try { $window.Icon = [Windows.Media.Imaging.BitmapFrame]::Create((New-Object Uri($icon))) } catch { }
    }
    $ui.TitleBar.Add_MouseLeftButtonDown({ param($sender, $e) if ($e.ButtonState -eq 'Pressed') { [Windows.Window]::GetWindow($sender).DragMove() } })
    $ui.MinButton.Add_Click({ param($sender) [Windows.Window]::GetWindow($sender).WindowState = 'Minimized' })
    $ui.CloseButton.Add_Click({ param($sender) [Windows.Window]::GetWindow($sender).Close() })
    $window.Add_KeyDown({ param($sender, $e) if ($e.Key -eq 'Escape') { $sender.Close() } })
    Set-PmOrb $ui 'idle' $false
    return $ui
}

function Set-PmOrb($ui, [string] $tone, [bool] $alive) {
    $hex = $script:PmTone[$tone]
    $core = New-Object Windows.Media.RadialGradientBrush
    $core.GradientOrigin = New-Object Windows.Point(0.35, 0.3)
    $core.GradientStops.Add((New-Object Windows.Media.GradientStop ([Windows.Media.Colors]::White), 0))
    $core.GradientStops.Add((New-Object Windows.Media.GradientStop (Get-PmColor $hex), 0.45))
    $core.GradientStops.Add((New-Object Windows.Media.GradientStop (Get-PmColor $hex 200), 1))
    $ui.OrbCore.Fill = $core
    $halo = New-Object Windows.Media.RadialGradientBrush
    $halo.GradientStops.Add((New-Object Windows.Media.GradientStop (Get-PmColor $hex 150), 0.25))
    $halo.GradientStops.Add((New-Object Windows.Media.GradientStop (Get-PmColor $hex 0), 1))
    $ui.OrbHalo.Fill = $halo
    $ui.OrbHalo.Visibility = if ($alive) { 'Visible' } else { 'Hidden' }
    $ui.OrbRing.Stroke = ConvertTo-PmBrush $hex
}

function Set-PmTile($dot, $value, $note, [string] $tone, [string] $text, [string] $detail, [string] $tip = $null) {
    $dot.Fill = ConvertTo-PmBrush $script:PmTone[$tone]
    $value.Text = $text
    $note.Text = if ([string]::IsNullOrWhiteSpace($detail)) { ' ' } else { $detail }
    $note.ToolTip = $tip
}

function Format-PmSince($iso) {
    if ([string]::IsNullOrWhiteSpace($iso)) { return '' }
    try {
        $at = [DateTime]::Parse($iso, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind).ToLocalTime()
    } catch { return '' }
    if ($at.Date -eq [DateTime]::Now.Date) { return 'Since ' + $at.ToString('HH:mm') }
    return 'Since ' + $at.ToString('MMM d, HH:mm', [Globalization.CultureInfo]::InvariantCulture)
}

$script:PmHeadlines = @{
    checking = @('Checking', 'idle', $false); running = @('Running', 'good', $true); starting = @('Starting', 'info', $true); waiting = @('Starting', 'info', $true)
    stopped = @('Stopped', 'idle', $false); manual = @('In a terminal', 'warn', $false); failed = @('Stopped', 'bad', $false)
    occupied = @('Port busy', 'warn', $false); 'other-bridge' = @('Other bridge', 'warn', $false)
    'missing-pnpm' = @('pnpm missing', 'bad', $false); error = @('Panel error', 'bad', $false)
}

<#
  $status: the controller's status JSON (ok, state, message, phone, versions).
  $notice: the last command's own result ({ text, ok }), shown until the next command.
#>
function Set-PmPanelStatus($ui, $status, $notice = $null) {
    $state = [string]$status.state
    $look = $script:PmHeadlines[$state]
    if (-not $look) { $look = @('Attention', 'warn', $false) }
    $ui.Headline.Text = $look[0]
    Set-PmOrb $ui $look[1] $look[2]
    $versions = $status.versions
    $running = $state -eq 'running'

    $detail = if ($running) { Format-PmSince $versions.since } elseif ($state -in @('stopped', 'starting', 'waiting')) { '' } else { [string]$status.message }
    if ($notice -and -not [string]::IsNullOrWhiteSpace($notice.text)) { $detail = [string]$notice.text }
    $ui.Detail.Text = $detail
    $ui.Detail.Foreground = if ($notice -and -not $notice.ok) { ConvertTo-PmBrush $script:PmTone.warn } else { $ui.Window.Resources['Soft'] }
    $ui.Detail.Visibility = if ([string]::IsNullOrWhiteSpace($detail)) { 'Collapsed' } else { 'Visible' }

    $restartNeeded = $false
    if (-not $running -or -not $versions) {
        foreach ($tile in 'Server', 'Chrome', 'Phone') {
            Set-PmTile $ui.($tile + 'Dot') $ui.($tile + 'Value') $ui.($tile + 'Note') 'idle' ([string][char]0x2014) ''
        }
        if ($running -and $null -ne $status.phone) {
            if ($status.phone) { Set-PmTile $ui.PhoneDot $ui.PhoneValue $ui.PhoneNote 'good' 'Private' 'Tailscale configured' }
            else { Set-PmTile $ui.PhoneDot $ui.PhoneValue $ui.PhoneNote 'idle' 'Off' '' }
        }
        $ui.ReloadButton.Visibility = 'Collapsed'
        $ui.BuildTag.Text = ''
    } else {
        switch ([string]$versions.server) {
            'current' { Set-PmTile $ui.ServerDot $ui.ServerValue $ui.ServerNote 'good' 'Current' '' }
            'restart' {
                $restartNeeded = $true
                $file = if ($versions.file) { ([string]$versions.file) -replace '^scripts/', '' } else { 'Older code' }
                Set-PmTile $ui.ServerDot $ui.ServerValue $ui.ServerNote 'warn' 'Restart needed' $file ([string]$versions.file)
            }
            default { Set-PmTile $ui.ServerDot $ui.ServerValue $ui.ServerNote 'idle' 'Unknown' '' }
        }
        $tabs = [int]$versions.tabs
        $older = [int]$versions.older
        $count = if ($tabs -eq 1) { '1 tab' } else { "$tabs tabs" }
        switch ([string]$versions.chrome) {
            'current' { Set-PmTile $ui.ChromeDot $ui.ChromeValue $ui.ChromeNote 'good' 'Current' $count }
            'older' { Set-PmTile $ui.ChromeDot $ui.ChromeValue $ui.ChromeNote 'warn' 'Older version' "$older of $count" }
            'none' { Set-PmTile $ui.ChromeDot $ui.ChromeValue $ui.ChromeNote 'idle' 'Not open' '' }
            'build-failed' {
                $first = (([string]$versions.build_error) -split "`n")[0]
                Set-PmTile $ui.ChromeDot $ui.ChromeValue $ui.ChromeNote 'bad' 'Build failing' $first ([string]$versions.build_error)
            }
            default { Set-PmTile $ui.ChromeDot $ui.ChromeValue $ui.ChromeNote 'idle' ([string][char]0x2014) '' }
        }
        $ui.ReloadButton.Visibility = if ([string]$versions.chrome -eq 'older') { 'Visible' } else { 'Collapsed' }
        if ($null -eq $status.phone) { Set-PmTile $ui.PhoneDot $ui.PhoneValue $ui.PhoneNote 'idle' 'Unknown' '' }
        elseif ($status.phone) { Set-PmTile $ui.PhoneDot $ui.PhoneValue $ui.PhoneNote 'good' 'Private' 'Tailscale configured' }
        else { Set-PmTile $ui.PhoneDot $ui.PhoneValue $ui.PhoneNote 'idle' 'Off' '' }
        $ui.BuildTag.Text = if ($versions.build) { 'UI ' + [string]$versions.build } else { '' }
    }
    # Point at the one button that brings the server current.
    if ($restartNeeded) {
        $ui.RestartButton.BorderBrush = ConvertTo-PmBrush $script:PmTone.warn
        $ui.RestartButton.Foreground = ConvertTo-PmBrush '#FDE68A'
    } else {
        $ui.RestartButton.ClearValue([Windows.Controls.Control]::BorderBrushProperty)
        $ui.RestartButton.ClearValue([Windows.Controls.Control]::ForegroundProperty)
    }
}

function Set-PmPanelBusy($ui, [bool] $busy, [string] $text = '') {
    $ui.Progress.Visibility = if ($busy) { 'Visible' } else { 'Hidden' }
    foreach ($button in @($ui.OpenButton, $ui.RestartButton, $ui.RebuildButton, $ui.ReloadButton)) { $button.IsEnabled = -not $busy }
    if ($busy -and $text) {
        $ui.Detail.Text = $text
        $ui.Detail.Foreground = $ui.Window.Resources['Soft']
        $ui.Detail.Visibility = 'Visible'
    }
}
